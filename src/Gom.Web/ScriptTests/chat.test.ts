import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { noConnection$ } from '../Scripts/view/offline.js';
import { avatarTone, clock } from '../Scripts/chat/model.js';
import type { Attachment, ChatMessage, Conversation } from '../Scripts/api.js';
import type { ChatDeps } from '../Scripts/pages/chat.js';
import type { Pusher, PushSupport } from '../Scripts/push.js';
import { STICKER_PACKS, STICKERS } from '../Scripts/stickers.js';
import { inFront } from '../Scripts/ui.js';
import { vi as vietnamese } from '../Scripts/strings/vi.js';
import { C1, C2, NOW, at, chat, created, later, me, msg, recalled, startChat, withLast, type Harness } from './chat-harness.js';
import { fail, fill, flush, ok, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const start = (opts: Parameters<typeof startChat>[1] = {}) => startChat(root, opts);

const rows = () => [...root.querySelectorAll<HTMLElement>('[data-chat]')];
/** Opens a row of the information panel (pictures and files, disappearing messages) inside it. */
const openRow = async (name: 'media' | 'disappear'): Promise<void> => { root.querySelector<HTMLElement>(`[data-group-row="${name}"]`)!.click(); await flush(); };

/**
 * jsdom has no layout: here each element of the page is 10 px below the one before it, so where the thread was scrolled to can
 * be read back. Also counts scrollIntoView, which must not be used (it scrolls the page as well as the thread).
 */
function fakeLayout() {
  const original = Element.prototype.getBoundingClientRect;
  const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
  const originalInto = proto.scrollIntoView;
  const top = (e: Element) => [...document.querySelectorAll('*')].indexOf(e) * 10;
  // As on screen: what is inside the thread moves up as far as the thread is scrolled.
  const shown = (e: Element) => { const box = e.parentElement?.closest<HTMLElement>('.msgs'); return top(e) - (box?.scrollTop ?? 0); };
  let intoView = 0;
  Element.prototype.getBoundingClientRect = function (this: Element) { const y = shown(this); return { top: y, bottom: y, left: 0, right: 0, width: 0, height: 0, x: 0, y, toJSON: () => ({}) } as DOMRect; };
  proto.scrollIntoView = () => { intoView++; };
  return {
    restore() { Element.prototype.getBoundingClientRect = original; proto.scrollIntoView = originalInto; },
    intoView: () => intoView,
    /** The message or divider now at the top of the thread, if one is. */
    landed(): Element | null {
      const box = root.querySelector<HTMLElement>('.msgs');
      if (box === null || box.scrollTop === 0) return null;
      return [...box.querySelectorAll('.newdiv, [data-msg]')].find((e) => top(e) - top(box) === box.scrollTop) ?? null;
    },
  };
}
const bubbles = () => [...root.querySelectorAll<HTMLElement>('[data-msg]')];
const compose = (value: string) => fill(root, 'textarea[name="message"]', value);
const submitForm = () => root.querySelector('form.composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

describe('chat: signed out and loading', () => {
  it('ACC-17: sends a signed-out visitor to sign in', async () => {
    const h = start({ api: { me: vi.fn(async () => fail('unauthorized', 401)) } });
    await flush();
    expect(h.go).toHaveBeenCalledWith('/sign-in');
  });

  it('ACC-17: goes to sign-in when the list says the session is gone', async () => {
    const h = start({ api: { conversations: vi.fn(async () => fail('unauthorized', 401)) } });
    await flush();
    expect(h.go).toHaveBeenCalledWith('/sign-in');
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('connects to the live socket once signed in, and not before', async () => {
    const h = start({ api: { me: vi.fn(async () => fail('unauthorized', 401)) } });
    await flush();
    expect(h.live.start).not.toHaveBeenCalled();
    const ok2 = start();
    await flush();
    expect(ok2.live.start).toHaveBeenCalledOnce();
  });

  it('UX-4: shows a failure in words', async () => {
    start({ api: { conversations: vi.fn(async () => fail('server', 500)) } });
    await flush();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('chat: the list', () => {
  it('CON-9: shows the empty state with a way to add friends', async () => {
    start();
    await flush();
    expect(text(root)).toContain('Chưa có cuộc trò chuyện nào');
    expect(root.querySelector('a[href="/friends"].btn')).not.toBeNull();
  });

  it('MSG-6: shows each conversation with the other person, the last message, the time and the unread count', async () => {
    const m = msg(3, 'minh', 'Tối nay ăn cơm nhé', at(12, 10));
    start({ chats: [withLast(m, { unread: 2 }), chat(C2, 'Lan')] });
    await flush();
    const [first, second] = rows();
    expect(text(first!)).toContain('Minh');
    expect(text(first!)).toContain('Tối nay ăn cơm nhé');
    expect(first!.querySelector('.av')!.textContent).toBe('M');
    expect(first!.querySelector('.tm')!.textContent).toMatch(/^\d{2}:\d{2}$/);
    expect(first!.querySelector('.badge')!.textContent).toBe('2');
    expect(first!.querySelector('.badge')!.getAttribute('aria-label')).toBe('2 tin chưa đọc');
    expect(first!.classList.contains('unread')).toBe(true);
    expect(text(second!)).toContain('Chưa có tin nhắn');
    expect(second!.querySelector('.badge')).toBeNull();
  });

  it('MSG-53: says "Bạn:" before a message you wrote yourself', async () => {
    start({ chats: [withLast(msg(1, 'mom', 'Mẹ nhắn', at(12)), { peer: { id: 'u-minh', gomId: 'minh', displayName: 'Minh' }, title: 'Minh' })] });
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Bạn: Mẹ nhắn');
  });

  it('MSG-30: shows 99+ for a very long unread count', async () => {
    start({ chats: [withLast(msg(1, 'minh'), { unread: 250 })] });
    await flush();
    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('99+');
  });

  it('MSG-54: links each row to its conversation', async () => {
    start({ chats: [chat(C1, 'Minh')] });
    await flush();
    expect(rows()[0]!.getAttribute('href')).toBe(`/c/${C1}`);
  });

  it('UX-19: keeps the call and info buttons in the header to their icons, each named for a screen reader and as a tooltip', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: {} });
    await flush();
    for (const sel of ['[data-info]', '[data-info-page-open]']) {
      const b = root.querySelector<HTMLElement>(sel)!;
      expect(b.querySelector('.lbl')).toBeNull();
      expect(b.getAttribute('aria-label')).toBe('Thông tin cuộc trò chuyện');
      expect(b.getAttribute('title')).toBe('Thông tin cuộc trò chuyện');
    }
  });

  const listPlus = () => root.querySelector<HTMLButtonElement>('button[data-list-plus]');
  const offered = () => [...root.querySelectorAll('[data-row-actions] [role="menuitem"]')].map((b) => text(b));

  it('CON-13: has one "+" beside the search, whose menu offers both ways and goes to each', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    expect(root.querySelectorAll('button[data-list-plus]')).toHaveLength(1);
    expect(listPlus()!.closest('.list-find')!.querySelector('input[name="filter"]')).not.toBeNull();

    listPlus()!.click(); await flush();
    expect(offered()).toEqual(['Thêm bạn', 'Nhóm mới']);
    root.querySelector<HTMLButtonElement>('[data-row-actions] [data-add-friend]')!.click(); await flush();
    expect(h.go).toHaveBeenLastCalledWith('/friends?add');

    listPlus()!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-row-actions] [data-new-group]')!.click(); await flush();
    expect(h.go).toHaveBeenLastCalledWith('/groups/new');
    expect(offered()).toEqual([]);
  });

  it('CON-13: has the "+" when there is no conversation too', async () => {
    start();
    await flush();
    listPlus()!.click(); await flush();
    expect(offered()).toEqual(['Thêm bạn', 'Nhóm mới']);
  });

  it('CON-8: always has links to friends and settings', async () => {
    start();
    await flush();
    expect(root.querySelector('.tabbar a[href="/friends"]')).not.toBeNull();
    expect(root.querySelector('.tabbar a[href="/settings"]')).not.toBeNull();
  });

  it('CON-8: has the three places at the foot, with Chats lit by the pill, in this order', async () => {
    start();
    await flush();
    const places = [...root.querySelectorAll<HTMLAnchorElement>('.tabbar .tab-i')];
    expect(places.map((a) => a.getAttribute('href'))).toEqual(['/', '/friends', '/settings']);
    expect(places.map((a) => a.getAttribute('aria-current'))).toEqual(['page', null, null]);
    expect(root.querySelectorAll('.tabbar .pill')).toHaveLength(1);
    expect(text(places[0]!)).toBe('Trò chuyện');
    expect(places[0]!.querySelector('svg.logo-mark')).not.toBeNull();   // Chats is Gom's mark
  });
});

describe('chat: friend requests', () => {
  const asker = { id: 'u-lan', gomId: 'lan', displayName: 'Lan', createdAt: '2026-12-01T09:00:00Z' };
  const minh = { gomId: 'minh', displayName: 'Minh' };
  const lists = (incoming: typeof asker[], friends: typeof minh[] = []) => vi.fn(async () => ok({ friends, incoming, outgoing: [] }));

  it('FRD-10: puts the number of requests waiting on the contacts icon, and nothing when none wait', async () => {
    start({ api: { friends: lists([asker, { ...asker, id: 'u-hoa', gomId: 'hoa', displayName: 'Hoa' }]) } });
    await flush();
    expect(root.querySelectorAll('a[href="/friends"] [data-requests]').length).toBe(1);
    expect(text(root.querySelector('a[href="/friends"] [data-requests]')!)).toBe('2');
    expect(root.querySelector('[data-requests]')!.getAttribute('aria-label')).toBe('2 lời mời kết bạn');
  });

  it('FRD-10: shows no number when no request waits', async () => {
    start({ api: { friends: lists([]) } });
    await flush();
    expect(root.querySelector('[data-requests]')).toBeNull();
  });

  it('FRD-10: says nothing about requests that were already there when the page opened', async () => {
    start({ api: { friends: lists([asker]) } });
    await flush();
    expect(root.querySelector('[data-friend-notice]')).toBeNull();
  });

  it('FRD-10: announces a new request, with a way to see it, and counts it', async () => {
    const friends = vi.fn(lists([]));
    const { handlers, go } = start({ api: { friends } });
    await flush();
    friends.mockImplementation(lists([asker]));
    handlers().friends!();
    await flush();
    expect(text(root.querySelector('[data-friend-notice]')!)).toContain('Lan muốn kết bạn với bạn');
    expect(text(root.querySelector('[data-requests]')!)).toBe('1');
    root.querySelector<HTMLButtonElement>('[data-friend-notice-do]')!.click();
    await flush();
    expect(go).toHaveBeenCalledWith('/friends');
    expect(root.querySelector('[data-friend-notice]')).toBeNull();
  });

  it('FRD-18: counts a request asked again within the hour, and says nothing about it', async () => {
    const friends = vi.fn().mockResolvedValueOnce(ok({ friends: [], incoming: [], outgoing: [] }))
      .mockResolvedValue(ok({ friends: [], incoming: [{ ...asker, quiet: true }], outgoing: [] }));
    const { handlers } = start({ api: { friends } });
    await flush();
    handlers().friends!();
    await flush();
    expect(text(root.querySelector('[data-requests]')!)).toBe('1');
    expect(root.querySelector('[data-friend-notice]')).toBeNull();
  });

  it('FRD-2: announces a new friend, with a way to write to them, and clears the number', async () => {
    const friends = vi.fn(lists([asker]));
    const { handlers, api } = start({ api: { friends, openDirect: vi.fn(async () => ok({ id: C2 })) }, chats: [chat(C2, 'Lan')] });
    await flush();
    friends.mockImplementation(lists([], [{ gomId: 'lan', displayName: 'Lan' }]));
    handlers().friends!();
    await flush();
    expect(text(root.querySelector('[data-friend-notice]')!)).toContain('Bạn và Lan đã là bạn bè');
    expect(root.querySelector('[data-requests]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-friend-notice-do]')!.click();
    await flush();
    expect(api.openDirect).toHaveBeenCalledWith('lan');
  });

  it('FRD-10: does not announce a request again when a frame comes for something else, and names only the new one when two wait', async () => {
    const friends = vi.fn(lists([asker]));
    const { handlers } = start({ api: { friends } });
    await flush();
    handlers().friends!();   // someone else's request was withdrawn: nothing is new here
    await flush();
    expect(root.querySelector('[data-friend-notice]')).toBeNull();
    friends.mockImplementation(lists([{ ...asker, id: 'u-hoa', gomId: 'hoa', displayName: 'Hoa' }, asker]));
    handlers().friends!();
    await flush();
    expect(text(root.querySelector('[data-friend-notice]')!)).toContain('Hoa muốn kết bạn với bạn');
    expect(text(root.querySelector('[data-requests]')!)).toBe('2');
  });

  it('FRD-10: lets the notice go by itself', async () => {
    const friends = vi.fn(lists([]));
    const { handlers, timers } = start({ api: { friends } });
    await flush();
    friends.mockImplementation(lists([asker]));
    handlers().friends!();
    await flush();
    expect(root.querySelector('[data-friend-notice]')).not.toBeNull();
    timers.filter((t) => t.live).at(-1)!.fn();
    await flush();
    expect(root.querySelector('[data-friend-notice]')).toBeNull();
  });

  it('FRD-10: catches the number up quietly when the connection comes back', async () => {
    const friends = vi.fn(lists([]));
    const { handlers } = start({ api: { friends } });
    await flush();
    friends.mockImplementation(lists([asker]));
    handlers().state(true);
    await flush();
    expect(text(root.querySelector('[data-requests]')!)).toBe('1');
    expect(root.querySelector('[data-friend-notice]')).toBeNull();   // the push told of it
  });

  it('UX-17: does not send a person away when the lists cannot be had', async () => {
    const { go } = start({ api: { friends: vi.fn(async () => fail('unauthorized', 401)) } });
    await flush();
    expect(go).not.toHaveBeenCalledWith('/sign-in');
  });
});

describe('chat: opening a conversation', () => {
  const chats = [withLast(msg(3, 'minh'), { lastReadSeq: 1, unread: 2 }), chat(C2, 'Lan')];
  const history = { [C1]: [msg(1, 'mom'), msg(2, 'minh'), msg(3, 'minh')] };

  it('MSG-54: opens on a click, changes the address, and shows the messages oldest first', async () => {
    const h = start({ chats, history });
    await flush();

    rows()[0]!.click();
    await flush();

    expect(h.nav.push).toHaveBeenCalledWith(`/c/${C1}`);
    expect(h.api.history).toHaveBeenCalledWith(C1, undefined);
    expect(bubbles().map((b) => b.getAttribute('data-msg'))).toEqual(['id1', 'id2', 'id3']);
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).toBe('thread');
    expect(text(root.querySelector('.th-head')!)).toContain('Minh');
  });

  it('MSG-54: does not take over a modified click (a new tab should open the link)', async () => {
    const h = start({ chats, history });
    await flush();
    rows()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await flush();
    expect(h.nav.push).not.toHaveBeenCalled();
  });

  it('MSG-54: opens straight from the address', async () => {
    const h = start({ path: `/c/${C1}`, chats, history });
    await flush();
    expect(h.api.history).toHaveBeenCalledWith(C1, undefined);
    expect(bubbles()).toHaveLength(3);
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).toBe('thread');
  });

  it('PLT-9: tells the app which conversation is looked at, and none once the list or the background is shown', async () => {
    const viewing = vi.fn();
    const h = start({ path: `/c/${C1}`, chats, history, viewing });
    await flush();
    expect(viewing).toHaveBeenLastCalledWith(C1);
    h.visible.value = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(viewing).toHaveBeenLastCalledWith(null);
    h.visible.value = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(viewing).toHaveBeenLastCalledWith(C1);
  });

  it('MSG-54: takes the address home when it names a conversation you are not in', async () => {
    const h = start({ path: `/c/${C2.replace('2', '3')}`, chats, history });
    await flush();
    expect(h.nav.replace).toHaveBeenCalledWith('/');
    expect(h.nav.path).toBe('/');
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).not.toBe('thread');
  });

  it('MSG-54: goes back to the list with the back button, and follows the browser back button', async () => {
    const h = start({ chats, history });
    await flush();
    rows()[0]!.click();
    await flush();

    root.querySelector<HTMLElement>('.th-head .back')!.click();
    await flush();
    expect(h.nav.push).toHaveBeenLastCalledWith('/');
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).toBe('list');

    h.nav.path = `/c/${C1}`; h.nav.pop();
    await flush();
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).toBe('thread');
  });

  it('UX-5: on a phone, slides the conversation in from the list and out again, for the back button and the back gesture', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q === '(max-width: 899.98px)', media: q } as MediaQueryList));
    const updates: Array<() => void> = [];
    const ends: Array<() => void> = [];
    const startViewTransition = vi.fn((update: () => void) => { updates.push(update); return { ready: Promise.resolve(), finished: new Promise<void>((resolve) => { ends.push(resolve); }) }; });
    Object.defineProperty(document, 'startViewTransition', { value: startViewTransition, configurable: true });
    onTestFinished(() => { delete (document as { startViewTransition?: unknown }).startViewTransition; delete document.documentElement.dataset.slide; vi.restoreAllMocks(); });
    const pane = () => root.querySelector('.chat')!.getAttribute('data-pane');
    const h = start({ chats, history });
    await flush();
    rows()[0]!.click(); await flush();
    expect(document.documentElement.dataset.slide).toBe('in');
    expect(pane()).toBe('list');   // the old page is being pictured
    updates.at(-1)!(); await flush();
    expect(pane()).toBe('thread');
    ends.at(-1)!(); await flush();
    expect(document.documentElement.dataset.slide).toBeUndefined();
    root.querySelector<HTMLElement>('.th-head .back')!.click(); await flush();
    expect(document.documentElement.dataset.slide).toBe('out');
    expect(pane()).toBe('thread');   // still the conversation until the picture is taken
    updates.at(-1)!(); await flush();
    expect(pane()).toBe('list');
    ends.at(-1)!(); await flush();
    rows()[0]!.click(); await flush(); updates.at(-1)!(); await flush(); ends.at(-1)!(); await flush();
    h.nav.path = '/'; h.nav.pop(); await flush();
    expect(pane()).toBe('thread');
    updates.at(-1)!(); await flush();
    expect(pane()).toBe('list');
    expect(startViewTransition).toHaveBeenCalledTimes(4);
  });

  it('MSG-54: marks the active row', async () => {
    start({ path: `/c/${C1}`, chats, history });
    await flush();
    expect(rows()[0]!.getAttribute('aria-current')).toBe('page');
    expect(rows()[1]!.getAttribute('aria-current')).toBeNull();
  });

  it('MSG-41: puts the "new messages" divider before what you had not read', async () => {
    start({ path: `/c/${C1}`, chats, history });
    await flush();
    const divider = root.querySelector('.newdiv')!;
    expect(text(divider)).toBe('2 tin nhắn mới');
    expect(divider.nextElementSibling!.getAttribute('data-msg')).toBe('id2');
  });

  it('DLV-10: marks the conversation read once it is open and visible, and clears the badge', async () => {
    const h = start({ path: `/c/${C1}`, chats, history });
    await flush();
    expect(h.api.markRead).toHaveBeenCalledWith(C1, 3);
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
  });

  it('DLV-10, MSG-20: does not mark it read while the page is hidden, and does when the page is shown again', async () => {
    const h = start({ path: `/c/${C1}`, chats, history });
    h.visible.value = false;
    await flush();
    expect(h.api.markRead).not.toHaveBeenCalled();
    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('2');

    h.visible.value = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();

    expect(h.api.markRead).toHaveBeenCalledWith(C1, 3);
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
  });

  it('MSG-55: keeps the day pills and run grouping from the model', async () => {
    start({ path: `/c/${C1}`, chats, history });
    await flush();
    expect(text(root.querySelector('.day')!)).toBe('Hôm nay');
    const mine = root.querySelector('[data-msg="id1"]')!;
    expect(mine.classList.contains('out')).toBe(true);
    expect(root.querySelector('[data-msg="id2"]')!.classList.contains('in')).toBe(true);
  });

  it('MSG-1: shows the time on each message and keeps line breaks', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh', 'dòng 1\ndòng 2')] } });
    await flush();
    const b = root.querySelector('[data-msg="id1"]')!;
    expect(b.querySelector('.txt')!.textContent).toBe('dòng 1\ndòng 2');
    expect(b.querySelector('.ts')!.textContent).toMatch(/\d{2}:\d{2}/);
  });

  it('SEC-24: never treats message text as HTML', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh', '<img src=x onerror=alert(1)><b>bold</b>')] } });
    await flush();
    expect(root.querySelector('[data-msg="id1"] img')).toBeNull();
    expect(root.querySelector('[data-msg="id1"] b')).toBeNull();
    expect(root.querySelector('[data-msg="id1"] .txt')!.textContent).toContain('<img');
  });
});

describe('chat: older messages', () => {
  it('MSG-5: offers to load older ones only when there are more, and puts them before the rest', async () => {
    const newest = [msg(51, 'minh'), msg(52, 'minh')];
    const api = {
      history: vi.fn(async (_id: string, before?: number) => before === undefined
        ? ok({ messages: [...newest].reverse(), hasMore: true })
        : ok({ messages: [msg(50, 'minh'), msg(49, 'minh')], hasMore: false })),
    };
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 52 })], api });
    await flush();

    const older = root.querySelector<HTMLButtonElement>('button[data-older]')!;
    older.click();
    await flush();

    expect(api.history).toHaveBeenLastCalledWith(C1, 51, undefined);   // a page, not a jump
    expect(bubbles().map((b) => b.getAttribute('data-msg'))).toEqual(['id49', 'id50', 'id51', 'id52']);
    expect(root.querySelector('button[data-older]')).toBeNull();
  });

  it('MSG-5: shows no such button when everything is loaded', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    expect(root.querySelector('button[data-older]')).toBeNull();
  });
});

describe('chat: a long thread at the bottom', () => {
  /** Messages `from` to `to`, newest first, as the server answers a page. */
  const run = (from: number, to: number): ChatMessage[] => Array.from({ length: to - from + 1 }, (_, i) => msg(to - i, 'minh'));
  const SLOW = 30_000;   // jsdom draws 400 rows slowly

  it('MSG-39: drops its oldest rows past 400 and offers them back, so a page left open does not grow for good', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 400 })], api: { history: vi.fn(async () => ok({ messages: run(1, 400), hasMore: false, lastSeq: 400 })) } });
    await flush();
    expect(bubbles()).toHaveLength(400);
    expect(root.querySelector('button[data-older]')).toBeNull();

    h.handlers().event(C1, created(msg(401, 'minh')));   // the 401st: cut to the newest 300 (102 to 401)
    await flush();

    expect(bubbles()).toHaveLength(300);
    expect(bubbles()[0]!.getAttribute('data-msg')).toBe('id102');
    expect(bubbles().at(-1)!.getAttribute('data-msg')).toBe('id401');
    expect(root.querySelector('button[data-older]')).not.toBeNull();
  }, SLOW);

  it('MSG-39: pages back from the oldest row it kept', async () => {
    const history = vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: run(1, 400), hasMore: false, lastSeq: 400 })
      : ok({ messages: run(100, 101), hasMore: false, lastSeq: 400 }));
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 400 })], api: { history } });
    await flush();
    h.handlers().event(C1, created(msg(401, 'minh')));
    await flush();

    root.querySelector<HTMLButtonElement>('button[data-older]')!.click();
    await flush();

    expect(history).toHaveBeenLastCalledWith(C1, 102, undefined);
    expect(bubbles()[0]!.getAttribute('data-msg')).toBe('id100');
  }, SLOW);

  it('MSG-39: keeps every row while the reader is further up, where it would take away what is being read', async () => {
    const history = vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: run(101, 450), hasMore: true, lastSeq: 450 })
      : ok({ messages: run(1, 100), hasMore: false, lastSeq: 450 }));
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 450 })], api: { history } });
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-older]')!.click();   // reading back: no longer at the bottom
    await flush();
    expect(bubbles()).toHaveLength(450);

    h.handlers().event(C1, created(msg(451, 'minh')));
    await flush();

    expect(bubbles()).toHaveLength(451);
    expect(bubbles()[0]!.getAttribute('data-msg')).toBe('id1');
  }, SLOW);

  /** A thread of 451 rows with the reader up in it (they paged back), ready to come back down. */
  async function readingBack(): Promise<Harness> {
    const history = vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: run(101, 450), hasMore: true, lastSeq: 450 })
      : ok({ messages: run(1, 100), hasMore: false, lastSeq: 450 }));
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 450 })], api: { history } });
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-older]')!.click();
    await flush();
    h.handlers().event(C1, created(msg(451, 'minh')));
    await flush();
    expect(bubbles()).toHaveLength(451);
    return h;
  }

  it('MSG-39: cuts it when the reader scrolls back down to the bottom', async () => {
    const h = await readingBack();
    root.querySelector('.msgs')!.dispatchEvent(new Event('scroll'));   // jsdom has no layout: every box is "at the bottom"
    h.timers.find((t) => t.ms === 150 && t.live)!.fn();   // the scrolling has come to rest
    await flush();
    expect(bubbles()).toHaveLength(300);
    expect(bubbles()[0]!.getAttribute('data-msg')).toBe('id152');
  }, SLOW);

  it('MSG-39: cuts it when the reader presses the arrow to the latest message', async () => {
    await readingBack();
    root.querySelector<HTMLButtonElement>('button[data-to-end]')!.click();
    await flush();
    expect(bubbles()).toHaveLength(300);
    expect(bubbles()[0]!.getAttribute('data-msg')).toBe('id152');
  }, SLOW);

  it('MSG-39: cuts the thread once the reader is back at the bottom, and takes the "new messages" divider away with the rows it stood by', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 400, lastReadSeq: 50, unread: 350 })], api: { history: vi.fn(async () => ok({ messages: run(1, 400), hasMore: false, lastSeq: 400 })) } });
    await flush();
    expect(root.querySelector('.newdiv')).not.toBeNull();   // the reader starts at the first unread message, not at the bottom

    root.querySelector<HTMLButtonElement>('button[data-to-end]')!.click();
    await flush();
    expect(bubbles()).toHaveLength(400);   // exactly 400: not yet past it
    h.handlers().event(C1, created(msg(401, 'minh')));
    await flush();

    expect(bubbles()[0]!.getAttribute('data-msg')).toBe('id102');
    expect(root.querySelector('.newdiv')).toBeNull();
  }, SLOW);
});

describe('chat: live updates', () => {
  const chats = [withLast(msg(1, 'minh'), { lastReadSeq: 1 }), chat(C2, 'Lan')];

  it('DLV-10: puts a new message in the open thread, and keeps the badge at zero while you are looking', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();

    h.handlers().event(C1, created(msg(2, 'minh', 'tin mới')));
    await flush();

    expect(bubbles().map((b) => b.getAttribute('data-msg'))).toEqual(['id1', 'id2']);
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
    expect(text(rows()[0]!)).toContain('tin mới');
    expect(h.api.markRead).toHaveBeenLastCalledWith(C1, 2);
  });

  describe('when the server says to slow down', () => {
    const waits = (h: Harness) => h.timers.filter((t) => t.live);

    it('DLV-7: asks again about that conversation after a moment, from where this device is', async () => {
      const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh'), msg(2, 'minh')] } });
      await flush();
      h.live.sync.mockClear();
      h.handlers().slow(C1);
      expect(h.live.sync).not.toHaveBeenCalled();     // not at once
      expect(waits(h).at(-1)!.ms).toBe(1000);
      waits(h).at(-1)!.fn();
      expect(h.live.sync).toHaveBeenCalledTimes(1);
      expect(h.live.sync).toHaveBeenCalledWith(C1, 2);
    });

    it('DLV-7: waits once however many times it is told, and can be told again after asking', async () => {
      const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
      await flush();
      h.live.sync.mockClear();
      const before = waits(h).length;
      h.handlers().slow(C1); h.handlers().slow(C1); h.handlers().slow(C1);
      expect(waits(h).length).toBe(before + 1);
      waits(h).at(-1)!.fn();
      expect(h.live.sync).toHaveBeenCalledTimes(1);
      h.handlers().slow(C1);
      expect(waits(h).length).toBe(before + 1);        // the first wait is spent; this is a new one
      waits(h).at(-1)!.fn();
      expect(h.live.sync).toHaveBeenCalledTimes(2);
    });

    it('DLV-7: does not ask for a conversation this device has not opened', async () => {
      const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
      await flush();
      h.live.sync.mockClear();
      h.handlers().slow(C2);
      waits(h).at(-1)!.fn();
      expect(h.live.sync).not.toHaveBeenCalled();
    });
  });

  it('UX-5: lets a message from someone else rise in once, and not the ones already there', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const rising = () => bubbles().map((b) => b.closest('.mrow')!.classList.contains('fresh'));
    h.handlers().event(C1, created(msg(2, 'minh', 'tin mới')));
    await flush();
    expect(rising()).toEqual([false, true]);
    h.timers.find((t) => t.ms === 600)!.fn();
    h.handlers().event(C1, created(msg(3, 'minh', 'nữa')));
    await flush();
    expect(rising()).toEqual([false, false, true]);
  });

  it('MSG-53: says "Đã gửi một hình ảnh" in the list when the last message is only a picture, and for a file too', async () => {
    const sender = { id: 'u-minh', displayName: 'Minh' };
    const pic = chat(C1, 'Minh', { lastSeq: 1, lastMessage: { seq: 1, body: '', createdAt: at(10), sender, attachment: 'image' } });
    const doc = chat(C2, 'Lan', { lastSeq: 1, lastMessage: { seq: 1, body: '', createdAt: at(10), sender: { id: 'u-lan', displayName: 'Lan' }, attachment: 'file' } });
    start({ chats: [pic, doc] });
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Đã gửi một hình ảnh');
    expect(text(rows()[1]!.querySelector('.pv')!)).toBe('Đã gửi một tệp');
  });

  it('MSG-53: takes the kind of the attachment for the list preview from a live message', async () => {
    const h = start({ chats: [chat(C2, 'Lan')], history: {} });
    await flush();
    h.handlers().event(C2, created({ ...msg(1, 'minh', '', at(12, 5), C2), attachments: [{ id: 'a1', kind: 'image', name: 'x.webp', size: 10, width: 4, height: 3 }] }));
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Đã gửi một hình ảnh');
  });

  it('MSG-6: counts a message in a conversation that is not open, and moves it to the top', async () => {
    const h = start({ chats, history: {} });
    await flush();

    h.handlers().event(C2, created(msg(1, 'minh', 'xin chào', at(12, 5), C2)));
    await flush();

    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C2, C1]);
    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('1');
  });

  it('DLV-10: counts it as unread when the page is hidden, even for the open conversation', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.visible.value = false;

    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();

    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('1');
    expect(h.api.markRead).not.toHaveBeenCalledWith(C1, 2);
  });

  it('MSG-6: does not count your own message from another device as unread', async () => {
    const h = start({ chats, history: {} });
    await flush();
    h.handlers().event(C1, created(msg(2, 'mom', 'từ điện thoại')));
    await flush();
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
    expect(text(rows()[0]!)).toContain('Bạn: từ điện thoại');
  });

  it('MSG-6: shows only the start of a long message in the list, though the thread has all of it', async () => {
    const long = 'x'.repeat(1000);
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.handlers().event(C1, created(msg(2, 'minh', long)));
    await flush();
    expect(rows()[0]!.querySelector('.pv')!.textContent).toHaveLength(200);
    expect(root.querySelector('[data-msg="id2"] .txt')!.textContent).toHaveLength(1000);
  });

  it('DLV-1, MSG-15: what was deleted for you elsewhere while this page was away goes when it connects again', async () => {
    const history = vi.fn(async () => ok({ messages: [msg(1, 'minh', 'một'), msg(2, 'minh', 'hai')], hasMore: false, lastSeq: 2 }));
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2, lastReadSeq: 2 })], api: { history } });
    await flush();
    expect(root.querySelector(".msgs")!.textContent).toContain("một");

    history.mockImplementation(async () => ok({ messages: [msg(2, 'minh', 'hai')], hasMore: false, lastSeq: 2 }));
    h.handlers().state(false);
    h.handlers().state(true);
    await flush();

    expect(root.querySelector(".msgs")!.textContent).not.toContain('một');
    expect(root.querySelector(".msgs")!.textContent).toContain('hai');
  });

  it('DLV-1: counts a repeated event only once', async () => {
    const h = start({ chats, history: {} });
    await flush();
    h.handlers().event(C2, created(msg(1, 'minh', 'x', at(12), C2)));
    h.handlers().event(C2, created(msg(1, 'minh', 'x', at(12), C2)));
    await flush();
    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('1');
  });

  it('DLV-1: asks the server for what it missed when a gap shows', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();

    h.handlers().event(C1, created(msg(4, 'minh')));
    await flush();

    expect(h.live.sync).toHaveBeenCalledWith(C1, 1);
  });

  it('DLV-1: asks even when only one message is missing', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.handlers().event(C1, created(msg(3, 'minh')));
    await flush();
    expect(h.live.sync).toHaveBeenCalledWith(C1, 1);
  });

  it('DLV-1: does not ask when the next message follows on', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();
    expect(h.live.sync).not.toHaveBeenCalled();
  });

  it('DLV-1: takes in a sync page, and asks for the next page while there is more', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();

    h.handlers().events(C1, [created(msg(2, 'minh')), created(msg(3, 'minh'))], true);
    await flush();

    expect(bubbles()).toHaveLength(3);
    expect(h.live.sync).toHaveBeenCalledWith(C1, 3);
    h.live.sync.mockClear();
    h.handlers().events(C1, [created(msg(4, 'minh'))], false);
    await flush();
    expect(h.live.sync).not.toHaveBeenCalled();
  });

  it('DLV-1: reloads the list when a message arrives for a conversation it has never heard of', async () => {
    const h = start({ chats, history: {} });
    await flush();
    const before = (h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length;

    h.handlers().event('99999999-9999-4999-8999-999999999999', created(msg(1, 'minh', 'ai đó', at(12), '99999999-9999-4999-8999-999999999999')));
    await flush();

    expect((h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before + 1);
  });

  it('DLV-6: after the connection comes back, reloads the list and catches the open thread up', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const before = (h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length;

    h.handlers().state(false);
    h.handlers().state(true);
    await flush();

    expect((h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before + 1);
    expect(h.live.sync).toHaveBeenCalledWith(C1, 1);
  });

  it('DLV-4: goes to sign-in when the session ends', async () => {
    const h = start();
    await flush();
    h.handlers().ended();
    expect(h.go).toHaveBeenCalledWith('/sign-in');
  });

  it('DLV-4: says so when another window took this one\'s place', async () => {
    const h = start();
    await flush();
    h.handlers().replaced();
    await flush();
    expect(text(root.querySelector('[role="status"]')!)).toContain('mở ở nơi khác');
  });

  it('DLV-4: tells the connection whether anyone is looking at the page', async () => {
    const h = start();
    await flush();
    expect(h.handlers().away!()).toBe(false);
    h.visible.value = false;
    expect(h.handlers().away!()).toBe(true);
  });

  it('DLV-4: tries again right away when the window comes to the front', async () => {
    const h = start();
    await flush();
    dispatchEvent(new Event('focus'));
    expect(h.live.retryNow).toHaveBeenCalled();
  });

  it('DLV-6: tries the connection again right away when the network comes back', async () => {
    const h = start();
    await flush();
    dispatchEvent(new Event('online'));
    expect(h.live.retryNow).toHaveBeenCalled();
  });

  it('DLV-6: tries the connection again right away when the page comes back into view', async () => {
    const h = start();
    await flush();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.live.retryNow).toHaveBeenCalled();
  });
});

describe('chat: writing', () => {
  const chats = [chat(C1, 'Minh')];
  const open = (extra: Record<string, unknown> = {}) => start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] }, api: extra });

  it('UX-19: has a labelled message field and a send button', async () => {
    open();
    await flush();
    const field = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!;
    expect(field.getAttribute('aria-label')).toBe('Nhập tin nhắn');
    expect(field.getAttribute('placeholder')).toBe('Nhập tin nhắn');
    expect(root.querySelector('button.send')!.getAttribute('aria-label')).toBe('Gửi');
  });

  // no requirement: layout and look, from design/design-notes.md
  it('leaves the field\'s height to the stylesheet, so it shrinks back once a long message is sent', async () => {
    open();
    await flush();
    compose('một\nhai\nba\nbốn');
    submitForm();
    await flush();
    expect(root.querySelector<HTMLTextAreaElement>('textarea')!.style.height).toBe('');
  });

  it('MSG-7: sends what you typed, shows it at once as being sent, then as sent', async () => {
    let finish: (r: ReturnType<typeof ok>) => void = () => undefined;
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve as never; }));
    const h = open({ send });
    await flush();

    compose('  xin chào  ');
    submitForm();
    await flush();

    expect(send).toHaveBeenCalledWith(C1, 'new-1', 'xin chào', undefined);
    const pending = root.querySelector('[data-msg="new-1"]')!;
    expect(pending.textContent).toContain('xin chào');
    expect(pending.getAttribute('data-state')).toBe('sending');
    expect(root.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');

    finish(ok({ ...msg(2, 'mom', 'xin chào'), clientId: 'new-1' }));
    await flush();

    expect(root.querySelector('[data-msg="new-1"]')).toBeNull();
    expect(root.querySelector('[data-msg="id2"]')!.textContent).toContain('xin chào');
    expect(text(rows()[0]!)).toContain('Bạn: xin chào');
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
    expect(h.live.sync).not.toHaveBeenCalled();
  });

  it('MSG-1: does not send an empty message', async () => {
    const send = vi.fn();
    open({ send });
    await flush();
    compose('   \n ');
    submitForm();
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('MSG-70: does not send words that show nothing', async () => {
    const send = vi.fn();
    open({ send });
    await flush();
    for (const words of ['\u200B', '\u2800', '\u3164 \uFEFF', '\uFE0F']) {
      compose(words);
      submitForm();
      await flush();
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('MSG-34: shows one copy when the live event for your own message arrives as well as the answer', async () => {
    const mine = { ...msg(2, 'mom', 'một lần'), clientId: 'new-1' };
    const h = open({ send: vi.fn(async () => ok(mine)) });
    await flush();
    compose('một lần');
    submitForm();
    h.handlers().event(C1, created(mine));
    await flush();
    expect(bubbles().filter((b) => b.textContent!.includes('một lần'))).toHaveLength(1);
  });

  it('MSG-34: shows a copy that arrives live first as the real message, not a second one', async () => {
    let finish: (r: unknown) => void = () => undefined;
    const mine = { ...msg(2, 'mom', 'đến trước'), clientId: 'new-1' };
    const h = open({ send: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    await flush();
    compose('đến trước');
    submitForm();
    await flush();

    h.handlers().event(C1, created(mine));
    await flush();
    expect(bubbles().filter((b) => b.textContent!.includes('đến trước'))).toHaveLength(1);
    finish(ok(mine));
    await flush();
    expect(bubbles().filter((b) => b.textContent!.includes('đến trước'))).toHaveLength(1);
  });

  it('MSG-7, MSG-8: marks a refused message as not sent, with the reason in words and two ways forward', async () => {
    open({ send: vi.fn(async () => fail('not_friends', 403)) });
    await flush();
    compose('không gửi được');
    submitForm();
    await flush();

    const failed = root.querySelector('[data-msg="new-1"]')!;
    expect(failed.getAttribute('data-state')).toBe('failed');
    expect(text(failed.parentElement!)).toContain('Chỉ nhắn tin được với bạn bè');
    expect(root.querySelector('button[data-retry]')).not.toBeNull();
    expect(root.querySelector('button[data-discard]')).not.toBeNull();
  });

  it('MSG-8: "Gửi lại" sends the same message with the same id, so it cannot arrive twice', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(fail('invalid_message', 400))
      .mockResolvedValueOnce(ok({ ...msg(2, 'mom', 'thử lại'), clientId: 'new-1' }));
    open({ send });
    await flush();
    compose('thử lại');
    submitForm();
    await flush();

    root.querySelector<HTMLButtonElement>('button[data-retry]')!.click();
    await flush();

    expect(send.mock.calls.map((c) => [c[1], c[2]])).toEqual([['new-1', 'thử lại'], ['new-1', 'thử lại']]);
    expect(root.querySelector('button[data-retry]')).toBeNull();
    expect(root.querySelector('[data-msg="id2"]')).not.toBeNull();
  });

  it('MSG-8: "Xóa" throws the unsent message away', async () => {
    open({ send: vi.fn(async () => fail('invalid_message', 400)) });
    await flush();
    compose('bỏ đi');
    submitForm();
    await flush();

    root.querySelector<HTMLButtonElement>('button[data-discard]')!.click();
    await flush();

    expect(root.querySelector('[data-msg="new-1"]')).toBeNull();
  });

  it('UX-6: keeps what you were typing in each conversation when you move between them', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], history: { [C1]: [msg(1, 'minh')], [C2]: [msg(1, 'minh', 'x', at(10), C2)] } });
    await flush();
    compose('dở dang');

    h.nav.path = `/c/${C2}`; h.nav.pop();
    await flush();
    expect(root.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');
    h.nav.path = `/c/${C1}`; h.nav.pop();
    await flush();
    expect(root.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('dở dang');
  });
});

describe('chat: the Enter key', () => {
  const setup = async () => {
    const send = vi.fn(async () => ok({ ...msg(2, 'mom', 'x'), clientId: 'new-1' }));
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { send } });
    await flush();
    return { send, h, field: root.querySelector<HTMLTextAreaElement>('textarea')! };
  };
  const press = (el: HTMLElement, init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(e);
    return e;
  };

  it('MSG-18: sends on Enter with a keyboard, and Shift+Enter makes a new line', async () => {
    const { send, field } = await setup();
    compose('gửi đi');
    expect(press(field, {}).defaultPrevented).toBe(true);
    await flush();
    expect(send).toHaveBeenCalledOnce();

    compose('dòng một');
    expect(press(field, { shiftKey: true }).defaultPrevented).toBe(false);
    await flush();
    expect(send).toHaveBeenCalledOnce();
  });

  it('MSG-18: does not send while a word is being composed (Vietnamese Telex and VNI use this)', async () => {
    const { send, field } = await setup();
    compose('vie^t');
    expect(press(field, { isComposing: true }).defaultPrevented).toBe(false);
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('MSG-18: leaves Enter as a new line on a phone, where the send button is for sending', async () => {
    const send = vi.fn();
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { send } });
    h.coarse.value = true;
    await flush();
    compose('hai dòng');
    expect(press(root.querySelector('textarea')!, {}).defaultPrevented).toBe(false);
    await flush();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('chat: scrolling', () => {
  function stubScroll(box: HTMLElement, o: { height: number; top: number; client: number }) {
    Object.defineProperty(box, 'scrollHeight', { value: o.height, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: o.client, configurable: true });
    box.scrollTop = o.top;
  }

  it('MSG-40: keeps the newest messages in view when the keyboard shortens the window, and leaves someone reading further up alone', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1 })], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const box = root.querySelector<HTMLElement>('.msgs')!;
    stubScroll(box, { height: 1000, top: 400, client: 600 });
    dispatchEvent(new Event('resize'));   // the height is noted: 600
    stubScroll(box, { height: 1000, top: 400, client: 300 });   // the keyboard: 300 left, the end now 300 away
    dispatchEvent(new Event('resize'));
    expect(box.scrollTop).toBe(1000);
    stubScroll(box, { height: 1000, top: 0, client: 600 });
    dispatchEvent(new Event('resize'));
    stubScroll(box, { height: 1000, top: 0, client: 300 });
    dispatchEvent(new Event('resize'));
    expect(box.scrollTop).toBe(0);
  });

  it('MSG-42: stays at the bottom for a new message when you were at the bottom', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1 })], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const box = root.querySelector<HTMLElement>('.msgs')!;
    stubScroll(box, { height: 1000, top: 900, client: 100 });
    box.dispatchEvent(new Event('scroll'));

    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();

    expect(box.scrollTop).toBe(1000);
  });

  it('MSG-43: does not pull you down when you have scrolled up to read', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1 })], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const box = root.querySelector<HTMLElement>('.msgs')!;
    stubScroll(box, { height: 1000, top: 200, client: 100 });
    box.dispatchEvent(new Event('scroll'));

    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();

    expect(box.scrollTop).toBe(200);
  });

  it('MSG-44: sending takes you to the newest, also from further up', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1 })], history: { [C1]: [msg(1, 'minh')] }, api: { send: vi.fn(() => new Promise<never>(() => {})) } });
    await flush();
    const box = root.querySelector<HTMLElement>('.msgs')!;
    stubScroll(box, { height: 1000, top: 200, client: 100 });
    box.dispatchEvent(new Event('scroll'));

    compose('đây');
    submitForm();
    await flush();

    expect(box.scrollTop).toBe(1000);
  });

  it('MSG-45: loading older messages keeps the one you were reading where it was', async () => {
    const api = { history: vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: [msg(51, 'minh')], hasMore: true }) : ok({ messages: [msg(50, 'minh')], hasMore: false })) };
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 51 })], api });
    await flush();
    const box = root.querySelector<HTMLElement>('.msgs')!;
    // The thread is 500 px taller once the older message is drawn.
    Object.defineProperty(box, 'scrollHeight', { get: () => root.querySelector('[data-msg="id50"]') === null ? 1000 : 1500, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 100, configurable: true });
    box.scrollTop = 30;
    box.dispatchEvent(new Event('scroll'));

    root.querySelector<HTMLButtonElement>('button[data-older]')!.click();
    await flush();

    expect(box.scrollTop).toBe(530);
  });
});


/** The page draws, then the second it gives a lost connection to come back runs out. */
const secondPasses = async (h: Harness): Promise<void> => { await flush(); h.timers.filter((t) => t.ms === 1000 && t.live).forEach((t) => t.fn()); await flush(); };

describe('chat: the connection banner', () => {
  const chats = [chat(C1, 'Minh')];

  it('PLT-5: shows nothing while connected, a warning when the connection is lost, and nothing again when it returns', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    expect(root.querySelector('.warn')).toBeNull();

    h.handlers().state(false);
    await secondPasses(h);
    expect(text(root.querySelector('.warn')!)).toContain('Mất kết nối');
    expect(root.querySelector('.warn')!.getAttribute('role')).toBe('status');

    h.handlers().state(true);
    await flush();
    expect(root.querySelector('.warn')).toBeNull();
  });

  it('UX-39: the other places of the window hear that the bar is up, and that it is gone', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.handlers().state(false);
    await secondPasses(h);
    expect(noConnection$.value).not.toBeNull();
    h.handlers().state(true);
    await flush();
    expect(noConnection$.value).toBeNull();
  });

  it('PLT-5: says nothing when the connection is back within 1 second', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();

    h.handlers().state(false);
    await flush();
    expect(root.querySelector('.warn')).toBeNull();
    const second = h.timers.find((t) => t.ms === 1000 && t.live)!;

    h.handlers().state(true);
    await flush();
    second.fn();
    await flush();
    expect(root.querySelector('.warn')).toBeNull();
  });

  it('PLT-5: counts the second again when the page comes back into view, so a bar raised while away does not show at once', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.handlers().state(false);
    await secondPasses(h);
    expect(root.querySelector('.warn')).not.toBeNull();

    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(root.querySelector('.warn')).toBeNull();
    await secondPasses(h);
    expect(root.querySelector('.warn')).not.toBeNull();
  });

  it('PLT-5: is one bar across the whole window, above both panes, not one in each pane', async () => {
    const h = start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    h.handlers().state(false);
    await secondPasses(h);
    expect(root.querySelectorAll('.warn')).toHaveLength(1);
    expect(root.querySelector('.chat > .warn')).not.toBeNull();
    expect(root.querySelector('.list-pane .warn, .thread-pane .warn')).toBeNull();
  });

  it('PLT-5: shows on the list as well, so a phone showing only the list still knows', async () => {
    const h = start({ chats });
    await flush();
    h.handlers().state(false);
    await secondPasses(h);
    expect(root.querySelectorAll('.chat > .warn')).toHaveLength(1);
  });

  it('PLT-5: has a "Thử lại" that tries to connect at once', async () => {
    const h = start({ chats });
    await flush();
    h.handlers().state(false);
    await secondPasses(h);
    h.live.retryNow.mockClear();
    (root.querySelector('.warn [data-retry]') as HTMLElement).click();
    expect(h.live.retryNow).toHaveBeenCalledOnce();
  });

  it('PLT-5: shows when the browser says it has been offline for a second, before the socket has noticed, and goes when it is back', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get');
    try {
      const h = start({ chats });
      await flush();
      expect(root.querySelector('.warn')).toBeNull();
      online.mockReturnValue(false);
      dispatchEvent(new Event('offline'));
      await secondPasses(h);
      expect(root.querySelector('.warn')).not.toBeNull();
      online.mockReturnValue(true);
      dispatchEvent(new Event('online'));
      await flush();
      expect(root.querySelector('.warn')).toBeNull();
      expect(h.live.retryNow).toHaveBeenCalled();
    } finally { online.mockRestore(); }
  });
});

describe('chat: sending while the connection is bad', () => {
  const chats = [chat(C1, 'Minh')];
  const open = (extra: Record<string, unknown> = {}, outbox: Harness['outbox']['items'] = []) =>
    start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] }, api: extra, outbox });
  const pendingOf = (id: string) => root.querySelector(`[data-msg="${id}"]`);
  const write = (body: string) => { compose(body); submitForm(); };
  const networkDown = () => fail('network', 0);

  it('MSG-7: keeps a message that could not be sent and waits, with a clock and a note, instead of calling it failed', async () => {
    open({ send: vi.fn(async () => networkDown()) });
    await flush();

    write('đi chợ');
    await flush();

    const queued = pendingOf('new-1')!;
    expect(queued.getAttribute('data-state')).toBe('queued');
    expect(queued.querySelector('.ts .i')).not.toBeNull();
    expect(text(queued.parentElement!)).toContain('Sẽ gửi khi có mạng');
    expect(root.querySelector('button[data-retry]')).toBeNull();
  });

  it('MSG-7: says "will try again" rather than "when there is a network" when the server, not the network, was the problem', async () => {
    open({ send: vi.fn(async () => fail('server', 503)) });
    await flush();
    write('máy chủ');
    await flush();
    expect(text(pendingOf('new-1')!.parentElement!)).toContain('Sẽ thử gửi lại');
    expect(text(pendingOf('new-1')!.parentElement!)).not.toContain('có mạng');
  });

  it('MSG-7: sends it again by itself when the live connection returns, and then it is an ordinary message', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(networkDown())
      .mockResolvedValueOnce(ok({ ...msg(2, 'mom', 'đi chợ'), clientId: 'new-1' }));
    const h = open({ send });
    await flush();
    write('đi chợ');
    await flush();

    h.handlers().state(false);
    h.handlers().state(true);
    await flush();

    expect(send.mock.calls.map((c) => c[1])).toEqual(['new-1', 'new-1']);
    expect(pendingOf('new-1')).toBeNull();
    expect(pendingOf('id2')).not.toBeNull();
  });

  it('MSG-7: sends it again when the browser says the network is back', async () => {
    const send = vi.fn().mockResolvedValueOnce(networkDown()).mockResolvedValueOnce(ok({ ...msg(2, 'mom', 'x'), clientId: 'new-1' }));
    open({ send });
    await flush();
    write('x');
    await flush();

    dispatchEvent(new Event('online'));
    await flush();

    expect(send).toHaveBeenCalledTimes(2);
    expect(pendingOf('id2')).not.toBeNull();
  });

  it('MSG-7: tries again on a timer too, waiting 1 s, 2 s, 4 s ... and never more than 30 s', async () => {
    const send = vi.fn(async () => networkDown());
    const h = open({ send });
    await flush();
    write('chờ');
    await flush();

    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const timer = h.timers.filter((t) => t.live).at(-1)!;
      waits.push(timer.ms);
      timer.fn();
      await flush();
    }

    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    expect(send).toHaveBeenCalledTimes(9);
  });

  it('MSG-7: stops the timer once the message has gone', async () => {
    const send = vi.fn().mockResolvedValueOnce(networkDown()).mockResolvedValueOnce(ok({ ...msg(2, 'mom', 'x'), clientId: 'new-1' }));
    const h = open({ send });
    await flush();
    write('x');
    await flush();
    h.handlers().state(true);
    await flush();
    const callsBefore = send.mock.calls.length;

    for (const t of h.timers) t.fn();
    await flush();

    expect(send.mock.calls.length).toBe(callsBefore);
  });

  it('MSG-7: keeps messages in the order they were written: the second waits for the first', async () => {
    const order: string[] = [];
    let n = 0;
    const send = vi.fn(async (_c: string, clientId: string, body: string) => {
      order.push(`${clientId}:${body}`);
      if (clientId === 'new-1' && n++ === 0) return networkDown();
      return ok({ ...msg(order.length + 1, 'mom', body), clientId });
    });
    const h = open({ send });
    await flush();

    write('một');
    await flush();
    write('hai');
    await flush();
    expect(order).toEqual(['new-1:một']);                 // the second was not tried while the first waits

    h.handlers().state(true);
    await flush();
    expect(order).toEqual(['new-1:một', 'new-1:một', 'new-2:hai']);
    expect(pendingOf('new-2')).toBeNull();
  });

  it('MSG-7: retries a busy server a few times and then gives up with the usual two choices', async () => {
    const send = vi.fn(async () => fail('server', 500));
    const h = open({ send });
    await flush();
    write('máy chủ bận');
    await flush();
    for (let i = 0; i < 6; i++) {
      h.timers.filter((t) => t.live).at(-1)?.fn();
      await flush();
    }

    expect(send.mock.calls.length).toBe(5);
    expect(pendingOf('new-1')!.getAttribute('data-state')).toBe('failed');
    expect(root.querySelector('button[data-retry]')).not.toBeNull();
    expect(root.querySelector('button[data-discard]')).not.toBeNull();
  });

  it('DLV-9: keeps a message while the server is away, however long, and sends it when it is back', async () => {
    let status = 502;
    const send = vi.fn(async () => (status === 0 ? ok({ ...msg(2, 'mom', 'x'), clientId: 'new-1' }) : fail('server', status)));
    const h = open({ send });
    await flush();
    write('x');
    await flush();
    for (status of [503, 504, 530, 502, 503, 504, 530, 0]) {
      h.timers.filter((t) => t.live).at(-1)!.fn();
      await flush();
    }
    expect(send).toHaveBeenCalledTimes(9);
    expect(pendingOf('id2')).not.toBeNull();
    expect(root.querySelector('button[data-retry]')).toBeNull();
  });

  it('MSG-7: waits as long as the server asks when told to slow down', async () => {
    const send = vi.fn(async () => fail('too_many_messages', 429, 7));
    const h = open({ send });
    await flush();
    write('nhanh quá');
    await flush();

    expect(pendingOf('new-1')!.getAttribute('data-state')).toBe('queued');
    expect(h.timers.filter((t) => t.live).at(-1)!.ms).toBe(7000);
  });

  it('MSG-7: keeps a message the server turned away as from an older page, to send after the reload, and does not retry it here', async () => {
    const send = vi.fn(async () => fail('update_required', 409));
    const h = open({ send });
    await flush();
    write('sau khi cập nhật');
    await flush();
    expect(pendingOf('new-1')!.getAttribute('data-state')).toBe('queued');
    expect(h.outbox.items.map((i) => i.body)).toEqual(['sau khi cập nhật']);
    expect(h.timers.filter((t) => t.live)).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('PLT-6: does not say "reconnecting" once the server has turned the page away as too old', async () => {
    const h = open();
    await flush();
    h.handlers().state(false);
    await secondPasses(h);
    expect(root.querySelector('.warn')).not.toBeNull();
    h.handlers().tooOld!();
    await flush();
    expect(root.querySelector('.warn')).toBeNull();
  });

  it('MSG-7: never waits less than a second, even if told zero', async () => {
    const h = open({ send: vi.fn(async () => fail('too_many_messages', 429, 0)) });
    await flush();
    write('ngay');
    await flush();
    expect(h.timers.filter((t) => t.live).at(-1)!.ms).toBe(1000);
  });

  it('MSG-7: keeps only one retry timer going even when two things are waiting', async () => {
    const send = vi.fn(async (_c: string, clientId: string) => (clientId === 'new-1' ? fail('invalid_message', 400) : fail('network', 0)));
    const h = open({ send });
    await flush();
    write('bị từ chối');
    await flush();
    write('chờ mạng');
    await flush();
    expect(h.timers.filter((t) => t.live)).toHaveLength(1);

    root.querySelector<HTMLButtonElement>('button[data-retry]')!.click();
    await flush();

    expect(h.timers.filter((t) => t.live)).toHaveLength(1);
  });

  it('MSG-7: starts the waits from one second again after something has gone through', async () => {
    const results = [fail('network', 0), fail('network', 0)];
    const send = vi.fn(async (_c: string, clientId: string) => results.shift() ?? ok({ ...msg(9, 'mom', 'x'), clientId, id: `ok-${clientId}` }));
    const h = open({ send });
    await flush();
    write('một');
    await flush();
    h.timers.filter((t) => t.live).at(-1)!.fn();   // second failure: the wait grows to 2 s
    await flush();
    expect(h.timers.filter((t) => t.live).at(-1)!.ms).toBe(2000);
    h.timers.filter((t) => t.live).at(-1)!.fn();   // goes through
    await flush();

    send.mockResolvedValueOnce(fail('network', 0));
    write('hai');
    await flush();
    expect(h.timers.filter((t) => t.live).at(-1)!.ms).toBe(1000);
  });

  it('MSG-7: a message the server refuses does not hold back the ones after it', async () => {
    const send = vi.fn(async (_c: string, clientId: string) =>
      clientId === 'new-1' ? fail('not_friends', 403) : ok({ ...msg(2, 'mom', 'tiếp'), clientId }));
    open({ send });
    await flush();
    write('bị từ chối');
    await flush();
    write('tiếp');
    await flush();

    expect(pendingOf('new-1')!.getAttribute('data-state')).toBe('failed');
    expect(pendingOf('id2')).not.toBeNull();
  });

  it('MSG-8: "Gửi lại" on a failed message puts it back in line and sends it', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(fail('empty_message', 400))
      .mockResolvedValueOnce(ok({ ...msg(2, 'mom', 'lại'), clientId: 'new-1' }));
    open({ send });
    await flush();
    write('lại');
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-retry]')!.click();
    await flush();
    expect(pendingOf('id2')).not.toBeNull();
  });

  it('DLV-9: goes to sign-in when the session has gone, and keeps the message', async () => {
    const h = open({ send: vi.fn(async () => fail('unauthorized', 401)) });
    await flush();
    write('hết phiên');
    await flush();
    expect(h.go).toHaveBeenCalledWith('/sign-in');
    expect(h.outbox.items.map((i) => i.body)).toEqual(['hết phiên']);
  });
});

describe('chat: the outbox survives a reload', () => {
  const chats = [chat(C1, 'Minh')];
  const open = (extra: Record<string, unknown> = {}, outbox: Harness['outbox']['items'] = []) =>
    start({ path: `/c/${C1}`, chats, history: { [C1]: [msg(1, 'minh')] }, api: extra, outbox });
  const write = (body: string) => { compose(body); submitForm(); };

  it('DLV-9: writes a message that could not be sent to the outbox, and takes it out once it has gone', async () => {
    const send = vi.fn().mockResolvedValueOnce(fail('network', 0)).mockResolvedValueOnce(ok({ ...msg(2, 'mom', 'giữ lại'), clientId: 'new-1' }));
    const h = open({ send });
    await flush();

    write('giữ lại');
    await flush();
    expect(h.outbox.items).toEqual([{ conversation: C1, clientId: 'new-1', body: 'giữ lại', createdAt: NOW.toISOString() }]);

    h.handlers().state(true);
    await flush();
    expect(h.outbox.items).toEqual([]);
  });

  it('DLV-9: also saves a message the moment it is written, in case the page is closed before the answer', async () => {
    let finish: (r: unknown) => void = () => undefined;
    const h = open({ send: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    await flush();
    write('đang bay');
    await flush();
    expect(h.outbox.items.map((i) => i.body)).toEqual(['đang bay']);
    finish(ok({ ...msg(2, 'mom', 'đang bay'), clientId: 'new-1' }));
    await flush();
    expect(h.outbox.items).toEqual([]);
  });

  it('MSG-9: keeps a message the server refused until it is thrown away', async () => {
    const h = open({ send: vi.fn(async () => fail('not_friends', 403)) });
    await flush();
    write('bị từ chối');
    await flush();
    expect(h.outbox.items).toMatchObject([{ body: 'bị từ chối', failed: { error: 'not_friends' } }]);

    root.querySelector<HTMLButtonElement>('button[data-discard]')!.click();

    expect(h.outbox.items).toEqual([]);
  });

  it('DLV-9, MSG-9: sends what was left over from before the page was closed, as the same message', async () => {
    const send = vi.fn(async (_c: string, clientId: string, body: string) => ok({ ...msg(2, 'mom', body), clientId }));
    const h = open({ send }, [{ conversation: C1, clientId: 'old-1', body: 'từ lần trước', createdAt: at(11) }]);
    await flush();

    expect(send).toHaveBeenCalledWith(C1, 'old-1', 'từ lần trước', undefined);
    expect(root.querySelector('[data-msg="id2"]')).not.toBeNull();
    expect(h.outbox.items).toEqual([]);
  });

  it('MSG-9: shows it as waiting until it has gone, and in the right place when sent', async () => {
    const send = vi.fn(async () => fail('network', 0));
    open({ send }, [{ conversation: C1, clientId: 'old-1', body: 'chờ nhé', createdAt: at(11) }]);
    await flush();
    const waiting = root.querySelector('[data-msg="old-1"]')!;
    expect(waiting.getAttribute('data-state')).toBe('queued');
    expect(waiting.textContent).toContain('chờ nhé');
  });

  it('MSG-9: drops a leftover for a conversation you are no longer in', async () => {
    const send = vi.fn();
    const h = open({ send }, [{ conversation: C2, clientId: 'old-2', body: 'đi lạc', createdAt: at(11) }]);
    await flush();
    expect(send).not.toHaveBeenCalled();
    expect(h.outbox.items).toEqual([]);
  });
});


describe('chat: groups', () => {
  const G1 = '33333333-3333-4333-8333-333333333333';
  const group = (extra: Partial<Conversation> = {}): Conversation =>
    ({ id: G1, kind: 'group', title: 'Gia đình', peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, memberCount: 4, ...extra });
  const gmsg = (seq: number, from: 'mom' | 'minh' | 'ba', body = `g${seq}`, when = at(10, seq)): ChatMessage => ({
    id: `g${seq}`, seq, conversationId: G1, clientId: `gc${seq}`, body, createdAt: when,
    sender: from === 'mom' ? { id: 'u-mom', displayName: 'Mẹ' } : from === 'minh' ? { id: 'u-minh', displayName: 'Minh' } : { id: 'u-ba', displayName: 'Chị Ba' },
  });

  it('MSG-54: shows the group name and its size, and no separate link to a members page', async () => {
    start({ path: `/c/${G1}`, chats: [group()], history: { [G1]: [gmsg(1, 'minh')] } });
    await flush();
    const head = root.querySelector('.th-head')!;
    expect(text(head)).toContain('Gia đình');
    expect(text(head)).toContain('4 thành viên');
    expect(head.querySelector(`a[href^="/groups/"]`)).toBeNull();
    expect(text(head)).not.toContain('@');
  });

  it('MSG-21: names who is speaking: the name before a run, the initials beside its last message, nothing for you', async () => {
    start({ path: `/c/${G1}`, chats: [group()], history: { [G1]: [gmsg(1, 'minh'), gmsg(2, 'minh'), gmsg(3, 'mom'), gmsg(4, 'ba')] } });
    await flush();
    const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;
    expect(text(row('g1').querySelector('.sender')!)).toBe('Minh');
    expect(row('g2').querySelector('.sender')).toBeNull();               // the same run
    expect(row('g1').querySelector('.av')).toBeNull();                   // not the last of the run
    expect(row('g2').querySelector('.av')!.textContent).toBe('M');
    expect(row('g3').querySelector('.sender')).toBeNull();               // you
    expect(row('g3').querySelector('.av')).toBeNull();
    expect(text(row('g4').querySelector('.sender')!)).toBe('Chị Ba');
    expect(row('g4').querySelector('.av')!.textContent).toBe('CB');
  });

  // no requirement: layout and look, from design/design-notes.md
  it('shows no names or initials in a one-to-one conversation', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    expect(root.querySelector('[data-msg="id1"] .sender')).toBeNull();
    expect(root.querySelector('[data-msg="id1"] .av')).toBeNull();
  });

  it('MSG-53: puts the speaker in front of a group\'s last message in the list', async () => {
    start({ chats: [group({ lastSeq: 1, lastMessage: { seq: 1, body: 'tối nay ăn gì', createdAt: at(11), sender: { id: 'u-minh', displayName: 'Minh' } } })] });
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Minh: tối nay ăn gì');
    expect(rows()[0]!.querySelector('.av')!.textContent).toBe('GĐ');
  });

  it('DLV-11: reloads the list when told it changed', async () => {
    const h = start({ chats: [group()] });
    await flush();
    const before = (h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length;
    h.handlers().conversations();
    await flush();
    expect((h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before + 1);
  });

  it('CON-8: has one way into friends and groups (the contacts page) in the header, and settings stays where it was', async () => {
    start({ chats: [] });
    await flush();
    expect(root.querySelector('.tabbar a[href="/friends"]')).not.toBeNull();
    expect(root.querySelector('.tabbar a[href="/settings"]')).not.toBeNull();
    expect(root.querySelector('header a[href="/groups/new"]')).toBeNull();
  });

  it('GRP-6: says "you are no longer in this group" when the open group disappears from the list', async () => {
    const h = start({ path: `/c/${G1}`, chats: [group()], history: { [G1]: [gmsg(1, 'minh')] } });
    await flush();
    (h.api.conversations as ReturnType<typeof vi.fn>).mockResolvedValueOnce(ok([]));
    h.handlers().conversations();
    await flush();
    expect(text(root.querySelector('.thread-pane')!)).toContain('Không tìm thấy cuộc trò chuyện');
  });
});


describe('chat: taking a message back', () => {
  const mine = msg(1, 'mom', 'lỡ gửi nhầm');
  const theirs = msg(2, 'minh', 'tin của Minh');
  const chats = [withLast(theirs, { lastReadSeq: 2 })];
  const open = (extra: Record<string, unknown> = {}, history = [mine, theirs], more: Record<string, unknown> = {}) =>
    start({ path: `/c/${C1}`, chats, history: { [C1]: history }, api: extra, ...more });
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;

  it('MSG-10: shows a recalled message as a placeholder with none of its words, in your voice and theirs', async () => {
    open({}, [{ ...msg(1, 'mom', ''), deleted: true }, { ...msg(2, 'minh', ''), deleted: true }]);
    await flush();
    expect(row('id1').classList.contains('recalled')).toBe(true);
    expect(text(row('id1'))).toContain('Bạn đã thu hồi một tin nhắn');
    expect(text(row('id2'))).toContain('Tin nhắn đã được thu hồi');
    expect(row('id1').querySelector('.txt:not(.gone)')).toBeNull();
  });

  it('MSG-10: names who took it back in a group', async () => {
    const G = '33333333-3333-4333-8333-333333333333';
    const ghost: ChatMessage = { ...msg(1, 'minh', '', at(10), G), deleted: true };
    start({ path: `/c/${G}`, chats: [{ id: G, kind: 'group', title: 'Nhóm', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 3 }], history: { [G]: [ghost] } });
    await flush();
    expect(text(root.querySelector('[data-msg="id1"]')!)).toContain('Minh đã thu hồi một tin nhắn');
  });

  it('MSG-10: offers the menu on every message that has arrived, and "Thu hồi" only on your own', async () => {
    open({ send: vi.fn(async () => fail('network', 0)) });
    await flush();
    expect(row('id1').querySelector('button[data-menu]')).not.toBeNull();
    expect(row('id2').querySelector('button[data-menu]')).not.toBeNull();
    row('id1').querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    expect(root.querySelector('button[data-recall]')).not.toBeNull();
    row('id2').querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    expect(root.querySelector('button[data-recall]')).toBeNull();
    expect(root.querySelector('button[data-reply]')).not.toBeNull();
    expect(root.querySelector('button[data-copy]')).not.toBeNull();

    compose('chưa gửi được');
    submitForm();
    await flush();
    expect(root.querySelector('[data-msg="new-1"] button[data-menu]')).toBeNull();   // still on its way
  });

  it('MSG-10: offers no menu on a message that has already been taken back', async () => {
    open({}, [{ ...msg(1, 'mom', ''), deleted: true }]);
    await flush();
    expect(row('id1').querySelector('button[data-menu]')).toBeNull();
  });

  it('MSG-38: takes it back only after asking, then shows the placeholder at once', async () => {
    const h = open({ recall: vi.fn(async () => ok(undefined)) });
    await flush();

    row('id1').querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-recall]')!.click();
    await flush();
    expect(h.api.recall).not.toHaveBeenCalled();
    expect(text(root.querySelector('.menu')!)).toContain('mọi người');

    root.querySelector<HTMLButtonElement>('button[data-confirm-recall]')!.click();
    await flush();

    expect(h.api.recall).toHaveBeenCalledWith(C1, 'id1');
    expect(row('id1').classList.contains('recalled')).toBe(true);
    expect(root.querySelector('.menu')).toBeNull();
  });

  it('MSG-38: can change its mind', async () => {
    const h = open({ recall: vi.fn(async () => ok(undefined)) });
    await flush();
    row('id1').querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-recall]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-cancel-recall]')!.click();
    await flush();
    expect(root.querySelector('.menu')).toBeNull();
    expect(h.api.recall).not.toHaveBeenCalled();
    expect(row('id1').classList.contains('recalled')).toBe(false);
  });

  it('UX-4: shows a refusal in words and leaves the message as it was', async () => {
    open({ recall: vi.fn(async () => fail('not_your_message', 403)) });
    await flush();
    row('id1').querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-recall]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-confirm-recall]')!.click();
    await flush();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(row('id1').classList.contains('recalled')).toBe(false);
  });

  it('MSG-10: turns a message into a placeholder when told live that someone took it back', async () => {
    const h = open();
    await flush();
    h.handlers().event(C1, recalled(theirs, 3));
    await flush();
    expect(row('id2').classList.contains('recalled')).toBe(true);
    expect(text(row('id2'))).not.toContain('tin của Minh');
  });

  it('DLV-1: does not ask for a catch-up when a recall takes a number but adds no message', async () => {
    const h = open();
    await flush();
    h.handlers().event(C1, recalled(theirs, 3));   // number 3 is the recall
    h.handlers().event(C1, created(msg(4, 'minh', 'tiếp theo')));
    await flush();
    expect(h.live.sync).not.toHaveBeenCalled();
    expect(bubbles().map((b) => b.getAttribute('data-msg'))).toEqual(['id1', 'id2', 'id4']);
  });

  it('DLV-1: starts from where the stream stood when the history was read, not from the last message', async () => {
    const h = open({}, [mine, theirs], { lastSeq: { [C1]: 4 } });   // numbers 3 and 4 were recalls
    await flush();
    h.handlers().event(C1, created(msg(5, 'minh', 'sau đó')));
    await flush();
    expect(h.live.sync).not.toHaveBeenCalled();
    h.handlers().event(C1, created(msg(7, 'minh', 'bỏ sót số 6')));
    await flush();
    expect(h.live.sync).toHaveBeenCalledWith(C1, 5);
  });

  it('DLV-1: catches up from the stream position after a reconnect', async () => {
    const h = open({}, [mine, theirs], { lastSeq: { [C1]: 4 } });
    await flush();
    h.handlers().state(false);
    h.handlers().state(true);
    await flush();
    expect(h.live.sync).toHaveBeenCalledWith(C1, 4);
  });

  it('MSG-10: updates the list when the last message is taken back, and takes it off the unread count once', async () => {
    const m = msg(2, 'minh', 'sắp thu hồi');
    const h = start({ chats: [withLast(m, { lastReadSeq: 1, unread: 1 })], history: {} });
    await flush();
    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('1');

    h.handlers().event(C1, recalled(m, 3));
    h.handlers().event(C1, recalled(m, 3));
    await flush();

    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Tin nhắn đã được thu hồi');
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
  });

  it('MSG-10: leaves the unread count alone when the message taken back was yours, or had already been read', async () => {
    const readOne = msg(1, 'minh', 'đã đọc');
    const unreadOne = msg(3, 'minh', 'chưa đọc');
    const own = msg(4, 'mom', 'của tôi');   // after the read position, so only the sender check stops it counting
    const h = start({ chats: [withLast(unreadOne, { lastReadSeq: 2, unread: 1 })], history: {} });
    await flush();

    h.handlers().event(C1, recalled(readOne, 4));   // before the read position
    h.handlers().event(C1, recalled(own, 6));       // yours
    await flush();

    expect(rows()[0]!.querySelector('.badge')!.textContent).toBe('1');
  });

  it('MSG-10: shows your own last message as taken back in the list at once', async () => {
    const own = msg(1, 'mom', 'tôi viết');
    const h = start({ path: `/c/${C1}`, chats: [withLast(own, { lastReadSeq: 1 })], history: { [C1]: [own] }, api: { recall: vi.fn(async () => ok(undefined)) } });
    await flush();
    row('id1').querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-recall]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-confirm-recall]')!.click();
    await flush();
    expect(h.api.recall).toHaveBeenCalled();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Bạn đã thu hồi một tin nhắn');
  });

  it('MSG-10: does not move a conversation to the top because a message in it was taken back', async () => {
    const old = msg(1, 'minh', 'cũ', at(9), C2);
    const h = start({ chats: [withLast(msg(3, 'minh', 'mới', at(11))), withLast(old, { id: C2, title: 'Lan', peer: { id: 'u-lan', gomId: 'lan', displayName: 'Lan' } })] });
    await flush();
    h.handlers().event(C2, recalled(old, 2));
    await flush();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C1, C2]);
  });

  it('MSG-10: shows a message that arrives already taken back as such, and does not count it as unread', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    h.handlers().event(C1, { seq: 1, kind: 'created', message: { ...msg(1, 'minh', ''), deleted: true } });
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Tin nhắn đã được thu hồi');
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
  });

  it('MSG-10: shows a recalled last message in the list as such, in your voice and theirs', async () => {
    const own = withLast(msg(1, 'mom'), { lastMessage: { seq: 1, body: '', createdAt: at(10), sender: { id: 'u-mom', displayName: 'Mẹ' }, deleted: true } });
    const their = chat(C2, 'Lan', { lastSeq: 1, lastMessage: { seq: 1, body: '', createdAt: at(10), sender: { id: 'u-lan', displayName: 'Lan' }, deleted: true } });
    start({ chats: [own, their] });
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Bạn đã thu hồi một tin nhắn');
    expect(text(rows()[1]!.querySelector('.pv')!)).toBe('Tin nhắn đã được thu hồi');
  });
});


describe('chat: who has seen your message', () => {
  const mine1 = msg(1, 'mom', 'tôi viết');
  const theirs2 = msg(2, 'minh', 'bạn viết');
  const chats = [withLast(theirs2, { lastReadSeq: 2 })];
  const open = (reads: { enabled: boolean; reads: { userId: string; seq: number }[] }, history = [mine1, theirs2], extra: Record<string, unknown> = {}) =>
    start({ path: `/c/${C1}`, chats, history: { [C1]: history }, api: { reads: vi.fn(async () => ok(reads)), ...extra } });
  const seen = () => root.querySelector('.seen');
  /** The words of the line (the readers' pictures come before them). */
  const seenWords = () => text(seen()!.lastElementChild!);
  const tick = (id: string) => root.querySelector(`[data-msg="${id}"] .tick`);
  const reached = (seq: number, read = 0) => open({ enabled: true, reads: [{ userId: 'u-minh', seq: read }], delivered: [{ userId: 'u-minh', seq }] } as never, [mine1]);

  it('MSG-36, MSG-37: has one check once sent, two once it has reached them, and the line "Đã xem" with the reader\'s picture once seen', async () => {
    reached(0);
    await flush();
    expect(tick('id1')!.getAttribute('aria-label')).toBe('Đã gửi');
    const one = tick('id1')!.querySelector('svg')!.innerHTML;

    document.body.replaceChildren(root = document.createElement('div'));
    reached(1);
    await flush();
    expect(tick('id1')!.classList.contains('t-delivered')).toBe(true);
    expect(tick('id1')!.getAttribute('aria-label')).toBe('Đã nhận');
    expect(tick('id1')!.querySelector('svg')!.innerHTML).not.toBe(one);

    document.body.replaceChildren(root = document.createElement('div'));
    reached(1, 1);
    await flush();
    expect(tick('id1')!.getAttribute('aria-label')).toBe('Đã nhận');   // the message keeps its two checks
    expect(seenWords()).toBe('Đã xem');
    expect(seen()!.querySelectorAll('[data-seen-reader] .av')).toHaveLength(1);   // the reader's own picture (their letter when they have none)
    expect(text(seen()!.querySelector('[data-seen-reader] .av')!)).toBe('M');
    expect(seen()!.querySelector('svg.logo-mark')).toBeNull();   // no longer Gom's mark
    expect(root.querySelector('.tick .av')).toBeNull();
  });

  it('MSG-36: turns to two checks the moment their device says it has it', async () => {
    const h = reached(0);
    await flush();

    h.handlers().delivered!(C1, 'u-minh', 1);
    await flush();

    expect(tick('id1')!.classList.contains('t-delivered')).toBe(true);
  });

  it('MSG-37: says "Đã xem" under your last message once the other person has read up to it', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 1 }] }, [mine1]);
    await flush();
    expect(seenWords()).toBe('Đã xem');
    expect(seen()!.parentElement!.querySelector('[data-msg="id1"]')).not.toBeNull();   // under that message
  });

  it('MSG-37: says nothing when the last message of the conversation is theirs, even if they read yours', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 2 }] });   // mine1, then theirs2
    await flush();
    expect(seen()).toBeNull();
  });

  it('MSG-37: says nothing while a newer message of yours is still on its way', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 1 }] }, [mine1], { send: vi.fn(async () => fail('network', 0)) });
    await flush();
    expect(seen()).not.toBeNull();
    compose('chưa gửi được');
    submitForm();
    await flush();
    expect(seen()).toBeNull();
  });

  it('MSG-37: says nothing when the last message was taken back', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 9 }] }, [mine1, { ...msg(3, 'mom', ''), deleted: true }]);
    await flush();
    expect(seen()).toBeNull();
  });

  it('MSG-37: says nothing until they have read that far', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 0 }] });
    await flush();
    expect(tick('id1')!.classList.contains('t-sent')).toBe(true);
    expect(tick('id1')!.getAttribute('aria-label')).toBe('Đã gửi');
  });

  it('MSG-37, MSG-20: says nothing when you have hidden yours, which hides theirs too', async () => {
    open({ enabled: false, reads: [] });
    await flush();
    expect(tick('id1')!.classList.contains('t-sent')).toBe(true);
  });

  it('MSG-36: marks each of your messages by how far they have read, and never marks theirs', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 2 }] }, [mine1, theirs2, msg(3, 'mom', 'tin sau')]);
    await flush();
    expect(tick('id1')!.classList.contains('t-delivered')).toBe(true);   // read, so it has certainly arrived
    expect(tick('id3')!.classList.contains('t-sent')).toBe(true);
    expect(tick('id2')).toBeNull();
    expect(seen()).toBeNull();   // the last message is not read yet
  });

  it('MSG-37: skips a message you took back, and shows nothing when you have written nothing', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 9 }] }, [mine1, { ...msg(3, 'mom', ''), deleted: true }]);
    await flush();
    expect(tick('id3')).toBeNull();

    root = document.createElement('div'); document.body.replaceChildren(root);   // a fresh page
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 9 }] }, [theirs2]);
    await flush();
    expect(root.querySelector('.tick')).toBeNull();
  });

  it('MSG-37: does not show it for a message still on its way', async () => {
    open({ enabled: true, reads: [{ userId: 'u-minh', seq: 9 }] }, [theirs2], { send: vi.fn(async () => fail('network', 0)) });
    await flush();
    compose('chưa gửi được');
    submitForm();
    await flush();
    expect(root.querySelector('.mrow[data-state="queued"] .tick, .mrow[data-state="failed"] .tick, .mrow[data-state="sending"] .tick')).toBeNull();
  });

  it('MSG-37: shows it as soon as they read, with no reload', async () => {
    const h = open({ enabled: true, reads: [] }, [mine1]);
    await flush();
    expect(tick('id1')!.classList.contains('t-sent')).toBe(true);
    expect(seen()).toBeNull();
    h.handlers().read(C1, 'u-minh', 1);
    await flush();
    expect(seenWords()).toBe('Đã xem');
  });

  it('MSG-37: never goes backwards when an older reading arrives late', async () => {
    const h = open({ enabled: true, reads: [{ userId: 'u-minh', seq: 1 }] }, [mine1]);
    await flush();
    h.handlers().read(C1, 'u-minh', 0);
    await flush();
    expect(seenWords()).toBe('Đã xem');
  });

  it('MSG-20: ignores a reading in a conversation that is not open, and one while you have it hidden', async () => {
    const h = open({ enabled: false, reads: [] });
    await flush();
    h.handlers().read(C1, 'u-minh', 1);
    await flush();
    expect(seen()).toBeNull();

    root = document.createElement('div'); document.body.replaceChildren(root);   // a fresh page
    const h2 = open({ enabled: true, reads: [] });
    await flush();
    h2.handlers().read(C2, 'u-minh', 1);
    await flush();
    expect(seen()).toBeNull();
  });

  it('MSG-20: asks again when told the list changed, because a switch may have been flipped', async () => {
    const h = open({ enabled: true, reads: [] });
    await flush();
    const before = (h.api.reads as ReturnType<typeof vi.fn>).mock.calls.length;
    h.handlers().conversations();
    await flush();
    expect((h.api.reads as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before + 1);
  });

  it('DLV-6: asks again after the connection comes back', async () => {
    const h = open({ enabled: true, reads: [] });
    await flush();
    const before = (h.api.reads as ReturnType<typeof vi.fn>).mock.calls.length;
    h.handlers().state(false);
    h.handlers().state(true);
    await flush();
    expect((h.api.reads as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before);
  });

  it('MSG-37: counts the people in a group who have seen it', async () => {
    const G = '33333333-3333-4333-8333-333333333333';
    const mineG: ChatMessage = { ...msg(1, 'mom', 'cả nhà ơi', at(10), G) };
    const h = start({
      path: `/c/${G}`, history: { [G]: [mineG] },
      chats: [{ id: G, kind: 'group', title: 'Nhóm', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 4 }],
      api: { reads: vi.fn(async () => ok({ enabled: true, reads: [{ userId: 'u-a', seq: 1 }, { userId: 'u-b', seq: 1 }, { userId: 'u-c', seq: 0 }] })) },
    });
    await flush();
    expect(seenWords()).toBe('Đã xem bởi 2');
    expect(seen()!.querySelectorAll('[data-seen-reader]')).toHaveLength(2);   // a picture for each who has read
    h.handlers().read(G, 'u-a', 5);   // the same person reading further is still one person
    await flush();
    expect(seenWords()).toBe('Đã xem bởi 2');
    h.handlers().read(G, 'u-c', 1);   // a new person is one more
    await flush();
    expect(seenWords()).toBe('Đã xem bởi 3');
    expect(seen()!.querySelectorAll('[data-seen-reader]')).toHaveLength(3);
    h.handlers().read(G, 'u-d', 1);
    await flush();
    expect(seenWords()).toBe('Đã xem bởi 4');
    expect(seen()!.querySelectorAll('[data-seen-reader]')).toHaveLength(3);   // no more than three faces; the words say how many
    expect(tick('id1')!.classList.contains('t-delivered')).toBe(true);   // all three others have read it, so it has certainly arrived
  });

  it('MSG-36, MSG-37: keeps one check in a group until everyone else has read', async () => {
    const G = '33333333-3333-4333-8333-333333333333';
    start({
      path: `/c/${G}`, history: { [G]: [msg(1, 'mom', 'cả nhà ơi', at(10), G)] },
      chats: [{ id: G, kind: 'group', title: 'Nhóm', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 4 }],
      api: { reads: vi.fn(async () => ok({ enabled: true, reads: [{ userId: 'u-a', seq: 1 }, { userId: 'u-b', seq: 1 }] })) },
    });
    await flush();
    expect(tick('id1')!.classList.contains('t-sent')).toBe(true);
    expect(seenWords()).toBe('Đã xem bởi 2');
  });
});

describe('chat: answering and copying', () => {
  const answer = (seq: number, from: 'mom' | 'minh', body: string, reply: ChatMessage['reply']): ChatMessage => ({ ...msg(seq, from, body), reply });
  const open = (extra: Record<string, unknown> = {}, messages: ChatMessage[] = [msg(1, 'minh', 'Tối nay ăn gì?'), msg(2, 'mom', 'tin của mẹ')]) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: messages.length })], history: { [C1]: messages }, api: extra });
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;
  const menuOf = async (id: string) => { row(id).querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush(); };
  const type = (body: string) => { const t = root.querySelector<HTMLTextAreaElement>('textarea')!; t.value = body; t.dispatchEvent(new Event('input', { bubbles: true })); };
  const submit = () => root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));

  it('MSG-12: starts an answer from the menu: a bar above the composer names who and shows the start of the message', async () => {
    open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    const bar = root.querySelector('[data-replybar]')!;
    expect(text(bar)).toContain('Đang trả lời Minh');
    expect(text(bar)).toContain('Tối nay ăn gì?');
    expect(root.querySelector('.menu')).toBeNull();
  });

  it('MSG-12: says "chính bạn" when you answer your own message', async () => {
    open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    expect(text(root.querySelector('[data-replybar]')!)).toContain('Đang trả lời chính bạn');
  });

  it('MSG-12: cuts the bar at a hundred characters without breaking an emoji', async () => {
    const long = '👍'.repeat(150);
    open({}, [msg(1, 'minh', long)]);
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    expect(root.querySelector('.replybar .rb-text span')!.textContent).toBe('👍'.repeat(100));
  });

  it('MSG-12: sends the answer with the id of the message it answers, and the bar goes', async () => {
    // A real server gives back the very client id it was sent.
    const send = vi.fn(async (_c: string, clientId: string) => ok({ ...msg(3, 'mom', 'ăn phở'), clientId, reply: { id: 'id1', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: 'Tối nay ăn gì?' } }));
    open({ send });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    type('ăn phở');
    submit();
    await flush();
    expect(send).toHaveBeenCalledWith(C1, expect.any(String), 'ăn phở', 'id1');
    expect(root.querySelector('[data-replybar]')).toBeNull();
    expect(text(root.querySelector('[data-quote="id1"]')!)).toContain('Tối nay ăn gì?');
  });

  it('MSG-12: shows the quote at once on a message still on its way', async () => {
    open({ send: vi.fn(() => new Promise(() => undefined)) });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    type('đang gửi');
    submit();
    await flush();
    expect(text(root.querySelector('[data-state="sending"] [data-quote]')!)).toContain('Minh');
  });

  it('MSG-12: cancels the answer with the close button', async () => {
    const send = vi.fn(async (_c: string, clientId: string) => ok({ ...msg(3, 'mom', 'x'), clientId }));
    open({ send });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-cancel-reply]')!.click();
    await flush();
    expect(root.querySelector('[data-replybar]')).toBeNull();
    type('thường');
    submit();
    await flush();
    expect(send).toHaveBeenCalledWith(C1, expect.any(String), 'thường', undefined);
  });

  it('MSG-12: drops the bar when the message being answered is taken back', async () => {
    const h = open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    h.handlers().event(C1, recalled(msg(1, 'minh', 'Tối nay ăn gì?'), 3));
    await flush();
    expect(root.querySelector('[data-replybar]')).toBeNull();
  });

  it('MSG-12: shows a quote with who wrote it, and says so when the quoted message is not there to see', async () => {
    open({}, [
      answer(1, 'minh', 'đáp một', { id: 'x1', sender: { id: 'u-mom', displayName: 'Mẹ' }, snippet: 'gốc của mẹ' }),
      answer(2, 'minh', 'đáp hai', { id: 'x2', sender: null, snippet: null }),
    ]);
    await flush();
    const q1 = text(root.querySelector('[data-quote="x1"]')!);
    expect(q1).toContain('Bạn');
    expect(q1).toContain('gốc của mẹ');
    const q2 = text(root.querySelector('[data-quote="x2"]')!);
    expect(q2).toContain('Tin nhắn không còn hiển thị');
    expect(root.querySelector('[data-quote="x2"]')!.tagName).toBe('DIV');
  });

  it('MSG-12: says what a message with only pictures, videos or files carried, in the quote and in the bar', async () => {
    const picture: Attachment = { id: 'p1', kind: 'image', name: 'a.webp', size: 2048, width: 40, height: 30 };
    open({}, [
      { ...msg(1, 'minh', ''), attachments: [picture] },
      answer(2, 'mom', 'đẹp', { id: 'x1', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: '', attachment: 'image' }),
      answer(3, 'mom', 'xem rồi', { id: 'x2', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: '', attachment: 'video' }),
      answer(4, 'mom', 'tải rồi', { id: 'x3', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: '', attachment: 'file' }),
      answer(5, 'mom', 'ừ', { id: 'x4', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: 'chữ và ảnh', attachment: 'image' }),
    ]);
    await flush();
    expect(root.querySelector('[data-quote="x1"] span')!.textContent).toBe('Hình ảnh');
    expect(root.querySelector('[data-quote="x2"] span')!.textContent).toBe('Video');
    expect(root.querySelector('[data-quote="x3"] span')!.textContent).toBe('Tệp');
    expect(root.querySelector('[data-quote="x4"] span')!.textContent).toBe('chữ và ảnh');
    row('id1').querySelector<HTMLButtonElement>('[data-quick-reply]')!.click();
    await flush();
    expect(root.querySelector('.replybar .rb-text span')!.textContent).toBe('Hình ảnh');
  });

  it('MSG-29: goes to the answered message when its quote is tapped, and marks it for a moment', async () => {
    open({}, [msg(1, 'minh', 'Tối nay ăn gì?'), msg(2, 'minh', 'giữa'), answer(3, 'mom', 'ăn phở', { id: 'id1', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: 'Tối nay ăn gì?' })]);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-quote="id1"]')!.click();
    await flush();
    expect(row('id1').classList.contains('found')).toBe(true);
    expect(root.querySelector('.menu')).toBeNull();
  });

  it('MSG-29: loads everything back to an answered one that is not on screen yet, in one request', async () => {
    const history = vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: [answer(52, 'mom', 'ăn phở', { id: 'id50', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: 'Tối nay ăn gì?' }), msg(51, 'minh')], hasMore: true })
      : ok({ messages: [msg(50, 'minh', 'Tối nay ăn gì?'), msg(49, 'minh')], hasMore: false }));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 52 })], api: { history } });
    await flush();
    expect(root.querySelector('[data-msg="id50"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-quote="id50"]')!.click();
    await flush();
    expect(history).toHaveBeenCalledTimes(2);   // the newest page, then one jump: not page after page
    expect(history).toHaveBeenLastCalledWith(C1, 51, 'id50');
    expect(row('id50').classList.contains('found')).toBe(true);
  });

  it('MSG-9: keeps the quote in the outbox so an answer written offline is still an answer after a reload', async () => {
    const h = open({ send: vi.fn(async () => fail('network', 0)) });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    type('trả lời lúc mất mạng');
    submit();
    await flush();
    const saved = h.outbox.items as unknown as { body: string; replyTo?: { id: string; snippet: string } }[];
    expect(saved[0]?.body).toBe('trả lời lúc mất mạng');
    expect(saved[0]?.replyTo).toMatchObject({ id: 'id1', snippet: 'Tối nay ăn gì?' });
  });

  it('MSG-57: copies the text of a message and says so', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const h = open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith('Tối nay ăn gì?');
    // A small toast over the thread, just above the message field; not the note in the list column.
    expect(text(root.querySelector('.thread-pane [data-copy-note]')!)).toBe('Đã sao chép tin nhắn.');
    expect(root.querySelector('.list-pane .note')).toBeNull();
    // It goes by itself.
    h.timers.filter((t) => t.live && t.ms === 2000).forEach((t) => t.fn());
    await flush();
    expect(root.querySelector('[data-copy-note]')).toBeNull();
  });

  it('MSG-57: says when copying is not possible', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => { throw new Error('no'); }) }, configurable: true });
    open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-copy]')!.click();
    await flush();
    expect(text(root.querySelector('.thread-pane [data-copy-note]')!)).toContain('Không sao chép được');
  });
});

describe('chat: passing a message on', () => {
  const chats = [chat(C1, 'Minh', { lastSeq: 2 }), chat(C2, 'Lan')];
  const open = (extra: Record<string, unknown> = {}, messages: ChatMessage[] = [msg(1, 'minh', 'Tối nay ăn gì?'), msg(2, 'mom', 'tin của mẹ')]) =>
    start({ path: `/c/${C1}`, chats, history: { [C1]: messages }, api: extra });
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;
  const pick = async (id: string) => {
    row(id).querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('button[data-forward]')!.click(); await flush();
  };
  const echo = vi.fn(async (conversation: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(11), conversation), id: `fw-${clientId}`, clientId }));
  const tick = (id: string) => { const box = root.querySelector<HTMLInputElement>(`[data-forward-pick="${id}"]`)!; box.checked = !box.checked; box.dispatchEvent(new Event('change', { bubbles: true })); };
  /** Ticks these conversations and presses "Chuyển tiếp". */
  const sendTo = async (...ids: string[]) => {
    for (const id of ids) tick(id);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-forward-send]')!.click();
    await flush(); await flush();
  };

  it('MSG-49: lists your conversations to choose from, and shows the start of the message', async () => {
    open();
    await flush();
    await pick('id1');
    const panel = root.querySelector('[data-forward-panel]')!;
    expect(text(panel)).toContain('Tối nay ăn gì?');
    expect([...panel.querySelectorAll('[data-forward-pick]')].map((b) => b.getAttribute('data-forward-pick'))).toEqual([C1, C2]);
    expect(panel.tagName).toBe('DIALOG');
    expect(root.querySelector<HTMLButtonElement>('[data-forward-send]')!.disabled).toBe(true);   // nothing ticked yet
    expect(root.querySelector('.menu')).toBeNull();
  });

  it('MSG-49: leaves hidden conversations out of the choices', async () => {
    start({ path: `/c/${C1}`, chats: [...chats, chat('33333333-3333-4333-8333-333333333333', 'Bà', { hidden: true })], history: { [C1]: [msg(1, 'minh', 'Tối nay ăn gì?')] } });
    await flush();
    await pick('id1');
    expect([...root.querySelectorAll('[data-forward-pick]')].map((b) => b.getAttribute('data-forward-pick'))).toEqual([C1, C2]);
  });

  it('MSG-49: finds a hidden conversation by search, and one ticked stays in view when the search is cleared', async () => {
    const C3 = '33333333-3333-4333-8333-333333333333';
    start({ path: `/c/${C1}`, chats: [...chats, chat(C3, 'Bà', { hidden: true })], history: { [C1]: [msg(1, 'minh', 'Tối nay ăn gì?')] } });
    await flush();
    await pick('id1');
    fill(root, '[data-forward-search]', 'bà');
    await flush();
    expect([...root.querySelectorAll('[data-hidden-list] [data-forward-pick]')].map((b) => b.getAttribute('data-forward-pick'))).toEqual([C3]);
    expect(text(root.querySelector('[data-forward-panel] [data-hidden-label]')!)).toBe('Đã ẩn');
    tick(C3);
    fill(root, '[data-forward-search]', '');
    await flush();
    expect(root.querySelector<HTMLInputElement>(`[data-forward-pick="${C3}"]`)!.checked).toBe(true);
  });

  it('MSG-16: sends the words to the chosen conversation as a new message with no answer attached, and says so', async () => {
    const send = echo.mockClear();
    open({ send });
    await flush();
    await pick('id1');
    await sendTo(C2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(C2, expect.any(String), 'Tối nay ăn gì?', undefined);
    expect(text(root)).toContain('Đã chuyển tiếp đến Lan');
    expect(root.querySelector('[data-forward-panel]')).toBeNull();
  });

  it('MSG-16: passes on a message that was itself an answer without its quote', async () => {
    const send = echo.mockClear();
    const answered: ChatMessage = { ...msg(1, 'minh', 'đáp'), reply: { id: 'x', sender: { id: 'u-mom', displayName: 'Mẹ' }, snippet: 'gốc' } };
    open({ send }, [answered]);
    await flush();
    await pick('id1');
    await sendTo(C2);
    expect(send).toHaveBeenCalledWith(C2, expect.any(String), 'đáp', undefined);
  });

  it('MSG-25: a message with an "@" is passed on as words that mention nobody', async () => {
    const send = echo.mockClear();
    open({ send }, [msg(1, 'minh', '@all họp tối nay')]);
    await flush();
    await pick('id1');
    await sendTo(C2);
    expect(send).toHaveBeenCalledWith(C2, expect.any(String), '@all họp tối nay', undefined, undefined, undefined, true);
  });

  it('MSG-25: one still waiting when the page is loaded again is sent mentioning nobody', async () => {
    const send = echo.mockClear();
    start({ path: `/c/${C1}`, chats, history: { [C1]: [] }, api: { send }, outbox: [{ conversation: C2, clientId: 'w1', body: '@all họp', createdAt: at(10), noMentions: true }] });
    await flush(); await flush();
    expect(send).toHaveBeenCalledWith(C2, 'w1', '@all họp', undefined, undefined, undefined, true);
  });

  it('MSG-49: cancels without sending anything', async () => {
    const send = echo.mockClear();
    open({ send });
    await flush();
    await pick('id1');
    root.querySelector<HTMLButtonElement>('[data-cancel-forward]')!.click();
    await flush();
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector('[data-forward-panel]')).toBeNull();
  });

  it('MSG-49: tells you when it was refused for good, and leaves nothing waiting in the other conversation', async () => {
    const h = open({ send: vi.fn(async () => fail('not_friends', 403)) });
    await flush();
    await pick('id1');
    await sendTo(C2);
    expect(text(root.querySelector('.note')!)).toContain('bạn bè');
    expect(h.outbox.items).toHaveLength(0);
  });

  it('MSG-49: leaves no failed message behind in the conversation it was refused by', async () => {
    open({ send: vi.fn(async () => fail('not_friends', 403)) });
    await flush();
    await pick('id1');
    await sendTo(C2);
    root.querySelector<HTMLAnchorElement>(`a[data-chat="${C2}"]`)!.click();
    await flush();
    expect(root.querySelector('[data-state="failed"]')).toBeNull();
    expect(root.querySelector('[data-msg]')).toBeNull();
  });

  it('MSG-9: writes it down before the send finishes, so closing the page does not lose it', async () => {
    const h = open({ send: vi.fn(() => new Promise(() => undefined)) });
    await flush();
    await pick('id1');
    await sendTo(C2);
    expect(h.outbox.items).toHaveLength(1);
    expect(h.outbox.items[0]).toMatchObject({ conversation: C2, body: 'Tối nay ăn gì?' });
  });

  it('MSG-7: keeps it waiting, and says so, when the network is down', async () => {
    const h = open({ send: vi.fn(async () => fail('network', 0)) });
    await flush();
    await pick('id1');
    await sendTo(C2);
    expect(text(root.querySelector('.note')!)).toContain('Sẽ gửi khi có mạng');
    expect(h.outbox.items).toHaveLength(1);
    expect(h.outbox.items[0]).toMatchObject({ conversation: C2, body: 'Tối nay ăn gì?' });
  });

  describe('with pictures and files', () => {
    const att = (id: string, kind: 'image' | 'file' = 'image', name = 'a.webp'): Attachment => ({ id, kind, name, size: 2048, width: 40, height: 30 });
    const withFiles = (body: string): ChatMessage => ({ ...msg(1, 'minh', body), attachments: [att('p1'), att('f1', 'file', 'bảng.xlsx')] });
    const copyOf = () => vi.fn(async (_c: string, from: string) => ok(att(`copy-${from}`, from.startsWith('f') ? 'file' : 'image')));
    const choose = () => sendTo(C2);

    it('MED-1: copies each picture and file into the other conversation, then sends the words with the copies', async () => {
      const send = echo.mockClear();
      const copyAttachment = copyOf();
      open({ send, copyAttachment }, [withFiles('xem này')]);
      await flush();
      await pick('id1');
      await choose();
      expect(copyAttachment.mock.calls).toEqual([[C2, 'p1'], [C2, 'f1']]);
      expect(send).toHaveBeenCalledWith(C2, expect.any(String), 'xem này', undefined, ['copy-p1', 'copy-f1']);
      expect(text(root)).toContain('Đã chuyển tiếp đến Lan');
    });

    it('MSG-49: passes on a message of only pictures', async () => {
      const send = echo.mockClear();
      open({ send, copyAttachment: copyOf() }, [withFiles('')]);
      await flush();
      await pick('id1');
      await choose();
      expect(send).toHaveBeenCalledWith(C2, expect.any(String), '', undefined, ['copy-p1', 'copy-f1']);
    });

    // no requirement: how the page reads and writes what goes to the server or an app
    it('never asks for a copy when the message has no picture or file', async () => {
      const copyAttachment = copyOf();
      open({ send: echo.mockClear(), copyAttachment });
      await flush();
      await pick('id1');
      await choose();
      expect(copyAttachment).not.toHaveBeenCalled();
    });

    it('MSG-49: queues nothing and says a connection is needed when the copy cannot be made for lack of one', async () => {
      const send = echo.mockClear();
      const h = open({ send, copyAttachment: vi.fn(async () => fail('network', 0)) }, [withFiles('xem này')]);
      await flush();
      await pick('id1');
      await choose();
      expect(text(root.querySelector('.note')!)).toContain('Cần có mạng để chuyển ảnh và tệp');
      expect(send).not.toHaveBeenCalled();
      expect(h.outbox.items).toHaveLength(0);
    });

    it('MSG-49: sends nothing when one of the copies is refused, and says why', async () => {
      const send = echo.mockClear();
      const copyAttachment = vi.fn(async (_c: string, from: string) => from === 'p1' ? ok(att('copy-p1')) : fail('not_friends', 403));
      const h = open({ send, copyAttachment }, [withFiles('xem này')]);
      await flush();
      await pick('id1');
      await choose();
      expect(text(root.querySelector('.note')!)).toContain('bạn bè');
      expect(send).not.toHaveBeenCalled();
      expect(h.outbox.items).toHaveLength(0);
    });

    it('ACC-17: goes to the sign-in page when the session has ended', async () => {
      const send = echo.mockClear();
      const h = open({ send, copyAttachment: vi.fn(async () => fail('unauthorized', 401)) }, [withFiles('xem này')]);
      await flush();
      await pick('id1');
      await choose();
      expect(h.go).toHaveBeenCalledWith('/sign-in');
      expect(send).not.toHaveBeenCalled();
    });

    it('MSG-49: writes the message down with the copies before the send finishes', async () => {
      const h = open({ send: vi.fn(() => new Promise(() => undefined)), copyAttachment: copyOf() }, [withFiles('xem này')]);
      await flush();
      await pick('id1');
      await choose();
      expect(h.outbox.items[0]).toMatchObject({ conversation: C2, body: 'xem này' });
      expect(h.outbox.items[0]!.attachments!.map((a) => a.id)).toEqual(['copy-p1', 'copy-f1']);
    });
  });

  describe('to several conversations', () => {
    const C3 = '33333333-3333-4333-8333-333333333333';
    const many = [chat(C1, 'Minh', { lastSeq: 2 }), chat(C2, 'Lan'), chat(C3, 'Hà'),
      ...[4, 5, 6, 7].map((n) => chat(`${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${String(n).repeat(12)}`, `Nhóm ${n}`))];
    const openMany = (extra: Record<string, unknown> = {}) =>
      start({ path: `/c/${C1}`, chats: many, history: { [C1]: [msg(1, 'minh', 'Tối nay ăn gì?')] }, api: extra });

    it('MSG-49: sends to each ticked conversation, then the note after it, and names them all', async () => {
      const send = echo.mockClear();
      openMany({ send });
      await flush();
      await pick('id1');
      root.querySelector<HTMLTextAreaElement>('[data-forward-note]')!.value = 'xem nhé';
      root.querySelector<HTMLTextAreaElement>('[data-forward-note]')!.dispatchEvent(new Event('input', { bubbles: true }));
      await sendTo(C2, C3);
      expect(send.mock.calls.map((c) => [c[0], c[2]])).toEqual([[C2, 'Tối nay ăn gì?'], [C2, 'xem nhé'], [C3, 'Tối nay ăn gì?'], [C3, 'xem nhé']]);
      expect(text(root.querySelector('.note')!)).toBe('Đã chuyển tiếp đến Lan, Hà.');
      expect(root.querySelector('[data-forward-panel]')).toBeNull();
    });

    it('MSG-49: says the button is for the ticked count', async () => {
      openMany();
      await flush();
      await pick('id1');
      tick(C2); tick(C3);
      await flush();
      expect(text(root.querySelector('[data-forward-send]')!)).toBe('Chuyển tiếp (2)');
    });

    it('MSG-49: narrows the list by name, and keeps what was ticked while it is hidden', async () => {
      openMany();
      await flush();
      await pick('id1');
      tick(C3);
      await flush();
      fill(root, '[data-forward-search]', 'lan');
      await flush();
      expect([...root.querySelectorAll('[data-forward-pick]')].map((b) => b.getAttribute('data-forward-pick'))).toEqual([C2]);
      fill(root, '[data-forward-search]', 'zzz');
      await flush();
      expect(root.querySelector('[data-forward-none]')).not.toBeNull();
      fill(root, '[data-forward-search]', '');
      await flush();
      expect(root.querySelector<HTMLInputElement>(`[data-forward-pick="${C3}"]`)!.checked).toBe(true);
    });

    it('MSG-49: lets at most five be ticked: the others wait, and it says why', async () => {
      openMany();
      await flush();
      await pick('id1');
      const ids = [...root.querySelectorAll('[data-forward-pick]')].map((b) => b.getAttribute('data-forward-pick')!);
      for (const id of ids.slice(0, 5)) tick(id);
      await flush();
      expect(root.querySelector('[data-forward-full]')).not.toBeNull();
      expect(root.querySelector<HTMLInputElement>(`[data-forward-pick="${ids[5]}"]`)!.disabled).toBe(true);
      expect(root.querySelector<HTMLInputElement>(`[data-forward-pick="${ids[0]}"]`)!.disabled).toBe(false);   // a ticked one can be unticked
      tick(ids[0]!);
      await flush();
      expect(root.querySelector('[data-forward-full]')).toBeNull();
      expect(root.querySelector<HTMLInputElement>(`[data-forward-pick="${ids[5]}"]`)!.disabled).toBe(false);
    });

    it('MSG-49: says which ones were refused and why, and which went', async () => {
      const send = vi.fn(async (conversation: string, clientId: string, body: string) =>
        conversation === C3 ? fail('not_friends', 403) : ok({ ...msg(1, 'mom', body, at(11), conversation), id: `fw-${clientId}`, clientId }));
      openMany({ send });
      await flush();
      await pick('id1');
      await sendTo(C2, C3);
      const said = text(root.querySelector('.note')!);
      expect(said).toContain('Đã chuyển tiếp đến Lan.');
      expect(said).toContain('Hà: ');
      expect(said).toContain('bạn bè');
    });

    it('MSG-49: sends no note where the message itself was refused', async () => {
      const send = vi.fn(async () => fail('not_friends', 403));
      openMany({ send });
      await flush();
      await pick('id1');
      fill(root, '[data-forward-note]', 'xem nhé');
      await sendTo(C2);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('UX-15: closes when the browser closes the dialog, sending nothing', async () => {
      const send = echo.mockClear();
      openMany({ send });
      await flush();
      await pick('id1');
      tick(C2);
      root.querySelector('[data-forward-panel]')!.dispatchEvent(new Event('close'));
      await flush();
      expect(root.querySelector('[data-forward-panel]')).toBeNull();
      expect(send).not.toHaveBeenCalled();
    });
  });

  it('MSG-10: offers no forwarding on a message taken back', async () => {
    open({}, [{ ...msg(1, 'minh', ''), deleted: true }]);
    await flush();
    expect(row('id1').querySelector('button[data-menu]')).toBeNull();
  });
});

describe('chat: muting', () => {
  const chats = [chat(C1, 'Minh', { lastSeq: 3, unread: 2, muted: true }), chat(C2, 'Lan', { lastSeq: 1, unread: 1 })];
  const open = (extra: Record<string, unknown> = {}, path = `/c/${C2}`) => start({ path, chats, history: { [C1]: [msg(1, 'minh')], [C2]: [msg(1, 'minh', 'x', at(10, 1), C2)] }, api: extra });
  const bell = () => root.querySelector<HTMLButtonElement>('.th-head button[data-mute]')!;

  it('MSG-53: marks a muted conversation in the list and greys its badge, and not the others', async () => {
    open({}, '/');
    await flush();
    const muted = root.querySelector(`[data-chat="${C1}"]`)!;
    const loud = root.querySelector(`[data-chat="${C2}"]`)!;
    expect(muted.querySelector('.mute-mark')).not.toBeNull();
    expect(muted.querySelector('.badge')!.classList.contains('muted')).toBe(true);
    expect(loud.querySelector('.mute-mark')).toBeNull();
    expect(loud.querySelector('.badge')!.classList.contains('muted')).toBe(false);
  });

  it('NOT-6: shows the switch in the thread with the state it is in', async () => {
    open({}, `/c/${C1}`);
    await flush();
    expect(bell().getAttribute('aria-pressed')).toBe('true');
    expect(bell().getAttribute('aria-label')).toBe('Bật lại thông báo');
  });

  const choose = async (key: string) => {
    bell().click();
    await flush();
    root.querySelector<HTMLButtonElement>(`[data-mute-panel] [data-mute-for="${key}"]`)!.click();
  };
  const until = (h: { api: { setMute: ReturnType<typeof vi.fn> } }) => new Date(h.api.setMute.mock.calls[0]![2] as string);

  it('NOT-6: asks for how long before muting, and mutes nothing until a choice is made', async () => {
    const h = open();
    await flush();
    bell().click();
    await flush();
    const panel = root.querySelector('[data-mute-panel]')!;
    expect([...panel.querySelectorAll('[data-mute-for]')].map((b) => b.textContent!.trim()))
      .toEqual(['Trong 1 giờ', 'Trong 4 giờ', 'Cho đến 8:00 sáng', 'Cho đến khi được mở lại']);
    expect(bell().getAttribute('aria-pressed')).toBe('false');
    expect(h.api.setMute).not.toHaveBeenCalled();
    panel.dispatchEvent(new Event('close'));
    await flush();
    expect(root.querySelector('[data-mute-panel]')).toBeNull();
    expect(h.api.setMute).not.toHaveBeenCalled();
  });

  it('UX-11: gives focus back to the bell when the dialog it opened is closed, not to the page', async () => {
    open();
    await flush();
    bell().focus();
    bell().click();
    await flush();
    const panel = root.querySelector('[data-mute-panel]')!;
    (panel.querySelector('[data-mute-for]') as HTMLElement).focus();   // focus moved into the dialog
    panel.dispatchEvent(new Event('close'));
    await flush();
    expect(root.querySelector('[data-mute-panel]')).toBeNull();
    expect(document.activeElement).toBe(bell());
  });

  it('UX-15: closes the dialog on a click on the dimmed area outside it, and not on a click inside it', async () => {
    const h = open();
    await flush();
    bell().click();
    await flush();
    const panel = root.querySelector<HTMLDialogElement>('[data-mute-panel]')!;
    panel.getBoundingClientRect = () => ({ left: 100, right: 300, top: 100, bottom: 300, width: 200, height: 200, x: 100, y: 100, toJSON: () => ({}) });
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 200 }));
    await flush();
    expect(root.querySelector('[data-mute-panel]')).not.toBeNull();
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }));
    await flush();
    expect(root.querySelector('[data-mute-panel]')).toBeNull();
    expect(h.api.setMute).not.toHaveBeenCalled();
  });

  it('NOT-6: mutes until turned back on at once, and asks the server with no end', async () => {
    const h = open();
    await flush();
    await choose('always');
    expect(bell().getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-mute-panel]')).toBeNull();
    await flush();
    expect(h.api.setMute).toHaveBeenCalledWith(C2, true, undefined);
    expect(root.querySelector(`[data-chat="${C2}"] .mute-mark`)).not.toBeNull();
  });

  it('NOT-6: mutes for one hour or four from now', async () => {
    for (const [key, hours] of [['1h', 1], ['4h', 4]] as const) {
      const h = open();
      await flush();
      await choose(key);
      await flush();
      expect(until(h).getTime() - NOW.getTime()).toBe(hours * 3_600_000);
      expect(bell().getAttribute('aria-pressed')).toBe('true');
    }
  });

  it('NOT-6: mutes until the next 8 in the morning by the phone\'s own clock', async () => {
    const h = open();
    await flush();
    await choose('8am');
    await flush();
    const end = until(h);
    expect([end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([8, 0, 0]);
    expect(end.getTime()).toBeGreaterThan(NOW.getTime());
    expect(end.getTime() - NOW.getTime()).toBeLessThanOrEqual(24 * 3_600_000);
  });

  it('NOT-6: says until when a mute for a while lasts, in the side panel', async () => {
    open();
    await flush();
    await choose('1h');
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-info]')!.click();
    await flush();
    expect(root.querySelector('[data-muted-until]')!.textContent).toContain(clock(new Date(NOW.getTime() + 3_600_000).toISOString()));
  });

  it('NOT-6: treats a mute for a while that has ended as not muted', async () => {
    start({ path: '/', chats: [chat(C1, 'Minh', { lastSeq: 3, unread: 2, muted: true, mutedUntil: new Date(NOW.getTime() - 1000).toISOString() })], history: {}, api: {} });
    await flush();
    const row = root.querySelector(`[data-chat="${C1}"]`)!;
    expect(row.querySelector('.mute-mark')).toBeNull();
    expect(row.querySelector('.badge')!.classList.contains('muted')).toBe(false);
  });

  it('NOT-6: unmutes with one tap, without asking how long', async () => {
    const h = open({}, `/c/${C1}`);
    await flush();
    bell().click();
    await flush();
    expect(root.querySelector('[data-mute-panel]')).toBeNull();
    expect(h.api.setMute).toHaveBeenCalledWith(C1, false, undefined);
    expect(bell().getAttribute('aria-pressed')).toBe('false');
  });

  it('UX-14: puts the switch back and says why when the server refuses', async () => {
    open({ setMute: vi.fn(async () => fail('server', 500)) });
    await flush();
    await choose('4h');
    await flush();
    expect(bell().getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('chat: notifications on this device', () => {
  const chats = [chat(C1, 'Minh', { lastSeq: 1, unread: 1 }), chat(C2, 'Lan', { lastSeq: 1, unread: 1 })];

  it('NOT-9: closes a conversation\'s notifications when it is opened, and again when the page comes back on screen', async () => {
    const h = start({ path: '/', chats, history: { [C1]: [msg(1, 'minh')], [C2]: [msg(1, 'minh', 'x', at(10, 1), C2)] }, api: {} });
    await flush();
    expect(h.notes).not.toHaveBeenCalled();
    root.querySelector<HTMLAnchorElement>(`[data-chat="${C2}"] a, a[data-chat="${C2}"]`)!.click();
    await flush();
    expect(h.notes).toHaveBeenCalledWith(C2);
    h.notes.mockClear();
    h.visible.value = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.notes).not.toHaveBeenCalled();
    h.visible.value = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.notes).toHaveBeenCalledWith(C2);
  });
});

describe('chat: the offer to turn on notifications', () => {
  const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'k', auth: 'a' } };
  const device = (over: { support?: PushSupport; permission?: NotificationPermission; subscribe?: Pusher['subscribe'] } = {}) => ({
    support: vi.fn(() => over.support ?? 'ok'), permission: vi.fn(() => over.permission ?? 'default'),
    subscribe: vi.fn(over.subscribe ?? (async () => SUB)), current: vi.fn(async () => SUB), unsubscribe: vi.fn(async () => undefined), clear: vi.fn(),
  });
  const offered = (subscribed = false) => vi.fn(async () => ok({ key: 'SERVERKEY', subscribed, level: 'name' as const }));
  const open = (pusher: Pusher | undefined, api: Record<string, unknown> = { pushState: offered() }) => start({ path: '/', chats: [chat(C1, 'Minh')], api, ...(pusher ? { pusher } : {}) });
  const bar = () => root.querySelector('[data-push-banner]');
  beforeEach(() => { try { localStorage.removeItem('gom-push-later'); } catch { /* none */ } });

  it('NOT-1: offers it on a device that can have it, and turns it on from the tap', async () => {
    const p = device();
    const h = open(p);
    await flush();
    expect(text(bar()!)).toContain('Bật thông báo');
    root.querySelector<HTMLButtonElement>('[data-push-yes]')!.click();
    await flush();
    expect(p.subscribe).toHaveBeenCalledWith('SERVERKEY');
    expect(h.api.setPush).toHaveBeenCalledWith(SUB, 'name');
    expect(bar()).toBeNull();
  });

  it('NOT-1: "Để sau" hides it on this device for good', async () => {
    open(device());
    await flush();
    root.querySelector<HTMLButtonElement>('[data-push-later]')!.click();
    await flush();
    expect(bar()).toBeNull();
    root = document.createElement('div'); document.body.replaceChildren(root);   // a fresh page
    open(device());
    await flush();
    expect(bar()).toBeNull();
  });

  it('NOT-1: is not offered where it cannot work or is already on', async () => {
    for (const [p, api] of [
      [undefined, { pushState: offered() }],
      [device({ support: 'unsupported' }), { pushState: offered() }],
      [device({ support: 'needs-home-screen' }), { pushState: offered() }],
      [device({ permission: 'denied' }), { pushState: offered() }],
      [device(), { pushState: offered(true) }],
      [device(), { pushState: vi.fn(async () => fail('unknown', 404)) }],
    ] as const) {
      root = document.createElement('div'); document.body.replaceChildren(root);   // a fresh page
      open(p as Pusher | undefined, api);
      await flush();
      expect(bar()).toBeNull();
    }
  });

  it('NOT-1: goes away when the person says no to the browser, and says so when the browser fails', async () => {
    const no = device({ subscribe: async () => 'denied' });
    const h = open(no);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-push-yes]')!.click();
    await flush();
    expect(bar()).toBeNull();
    expect(h.api.setPush).not.toHaveBeenCalled();

    root = document.createElement('div'); document.body.replaceChildren(root);   // a fresh page
    open(device({ subscribe: async () => 'failed' }));
    await flush();
    root.querySelector<HTMLButtonElement>('[data-push-yes]')!.click();
    await flush();
    expect(text(bar()!)).toContain('Không bật được');
    expect(root.querySelector('[data-push-yes]')).toBeNull();
  });

  it('NOT-10: says once that a browser without a push service (Helium) cannot get them, and does not offer them there again', async () => {
    open(device({ subscribe: async () => 'no-service' }));
    await flush();
    root.querySelector<HTMLButtonElement>('[data-push-yes]')!.click();
    await flush();
    expect(text(bar()!)).toContain('không có dịch vụ thông báo đẩy');
    expect(text(bar()!)).toContain('Helium');
    expect(root.querySelector('[data-push-yes]')).toBeNull();

    root = document.createElement('div'); document.body.replaceChildren(root);   // a fresh page on the same device
    open(device({ subscribe: async () => 'no-service' }));
    await flush();
    expect(bar()).toBeNull();
  });
});

describe('chat: deleting a message for yourself', () => {
  const messages = [msg(1, 'minh', 'của Minh'), msg(2, 'mom', 'của mẹ')];
  const open = (extra: Record<string, unknown> = {}) => start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: messages }, api: extra });
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`);
  const menuOf = async (id: string) => { row(id)!.querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush(); };

  it('MSG-38: is offered on someone else\'s message and on your own', async () => {
    open();
    await flush();
    await menuOf('id1');
    expect(root.querySelector('button[data-hide]')).not.toBeNull();
    expect(root.querySelector('button[data-recall]')).toBeNull();
    // Your own: one "Gỡ", which then asks which of the two.
    await menuOf('id2');
    expect(root.querySelector('button[data-hide]')).toBeNull();
    root.querySelector<HTMLButtonElement>('button[data-recall]')!.click();
    await flush();
    expect(text(root.querySelector('.menu [data-confirm-recall]')!)).toContain('Thu hồi với mọi người');
    expect(text(root.querySelector('.menu [data-confirm-hide]')!)).toContain('Người khác vẫn thấy');
  });

  it('MSG-38: your own message can be deleted just for you from the same choice', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-recall]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-confirm-hide]')!.click();
    await flush();
    expect(h.api.hideMessage).toHaveBeenCalledWith(C1, 'id2');
    expect(row('id2')).toBeNull();
  });

  it('MSG-15: asks first and says the others still see it, and does nothing until yes', async () => {
    const h = open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-hide]')!.click();
    await flush();
    expect(text(root.querySelector('.menu')!)).toContain('Người khác vẫn thấy');
    expect(h.api.hideMessage).not.toHaveBeenCalled();
    expect(row('id1')).not.toBeNull();
  });

  it('MSG-15: takes its pictures out of the side panel too', async () => {
    localStorage.setItem('gom-info', '1');
    const picture = { attachment: { id: 'px', kind: 'image' as const, name: 'a.webp', size: 1, width: 4, height: 3 }, messageId: 'id1', seq: 1, createdAt: at(10) };
    open({ media: vi.fn(async (_c: string, kind: string) => ok({ items: kind === 'image' ? [picture] : [], hasMore: false })) });
    await flush();
    await openRow('media');
    expect(root.querySelector('[data-info-pic="px"]')).not.toBeNull();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-hide]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-confirm-hide]')!.click();
    await flush();
    expect(root.querySelector('[data-info-pic="px"]')).toBeNull();
    localStorage.removeItem('gom-info');
  });

  it('MSG-15: removes it from view after yes, and asks the server and the list again', async () => {
    const h = open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-hide]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-confirm-hide]')!.click();
    await flush();
    expect(h.api.hideMessage).toHaveBeenCalledWith(C1, 'id1');
    expect(row('id1')).toBeNull();
    expect(row('id2')).not.toBeNull();
    expect(h.api.conversations).toHaveBeenCalledTimes(2);
  });

  it('MSG-15: keeps it and says why when the server refuses', async () => {
    open({ hideMessage: vi.fn(async () => fail('server', 500)) });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-hide]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-confirm-hide]')!.click();
    await flush();
    expect(row('id1')).not.toBeNull();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('MSG-15: cancels without asking the server', async () => {
    const h = open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-hide]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-cancel-hide]')!.click();
    await flush();
    expect(h.api.hideMessage).not.toHaveBeenCalled();
    expect(root.querySelector('.menu')).toBeNull();
    expect(row('id1')).not.toBeNull();
  });

  it('MSG-15: drops a message when another device of yours deleted it', async () => {
    const h = open();
    await flush();
    h.handlers().hidden(C1, 'id2');
    await flush();
    expect(row('id2')).toBeNull();
    expect(row('id1')).not.toBeNull();
  });

  it('MSG-15: drops the bar above the composer if the message being answered was deleted for you', async () => {
    const h = open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    expect(root.querySelector('[data-replybar]')).not.toBeNull();
    h.handlers().hidden(C1, 'id1');
    await flush();
    expect(root.querySelector('[data-replybar]')).toBeNull();
  });
});

describe('chat: where reading starts', () => {
  let layout: ReturnType<typeof fakeLayout>;
  beforeEach(() => { layout = fakeLayout(); });
  afterEach(() => layout.restore());
  const history = { [C1]: [msg(1, 'mom'), msg(2, 'minh'), msg(3, 'minh')] };
  const unreadChats = [withLast(msg(3, 'minh'), { lastReadSeq: 1, unread: 2 }), chat(C2, 'Lan')];

  it('MSG-41: scrolls to the first unread message when a conversation with unread messages is opened', async () => {
    start({ path: `/c/${C1}`, chats: unreadChats, history });
    await flush();
    expect(layout.landed()?.classList.contains('newdiv')).toBe(true);
    expect(layout.intoView()).toBe(0);   // never scrollIntoView: it moves the page too, and the header goes off screen
  });

  it('MSG-41: does not scroll to a divider when nothing is unread', async () => {
    start({ path: `/c/${C1}`, chats: [withLast(msg(3, 'minh'), { lastReadSeq: 3, unread: 0 })], history });
    await flush();
    expect(layout.landed()).toBeNull();
  });

  it('MSG-41: jumps once, and a new message afterwards does not drag you back to the divider', async () => {
    const h = start({ path: `/c/${C1}`, chats: unreadChats, history });
    await flush();
    expect(layout.landed()?.classList.contains('newdiv')).toBe(true);
    const box = root.querySelector<HTMLElement>('.msgs')!;
    box.scrollTop = 7;   // the person has moved on from there
    h.handlers().event(C1, created(msg(4, 'minh', 'mới')));
    await flush();
    expect(box.scrollTop).toBe(7);
  });

  it('MSG-41: also jumps when you open a conversation you had already loaded', async () => {
    const h = start({ chats: unreadChats, history });
    await flush();
    root.querySelectorAll<HTMLAnchorElement>('a[data-chat]')[0]!.click();
    await flush();
    expect(layout.landed()?.classList.contains('newdiv')).toBe(true);
    expect(h.nav.push).toHaveBeenCalledWith(`/c/${C1}`);
  });

  it('MSG-43: says how many new messages arrived while you read further up, and the button takes you down', async () => {
    const h = start({ path: `/c/${C1}`, chats: unreadChats, history });
    await flush();
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
    h.handlers().event(C1, created(msg(4, 'minh', 'mới một')));
    h.handlers().event(C1, created(msg(5, 'minh', 'mới hai')));
    await flush();
    const pill = root.querySelector<HTMLButtonElement>('[data-jump-bottom]')!;
    expect(text(pill)).toContain('2 tin mới');
    pill.click();
    await flush();
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
  });

  it('MSG-43: does not count your own messages or a repeat of one already shown', async () => {
    const h = start({ path: `/c/${C1}`, chats: unreadChats, history });
    await flush();
    h.handlers().event(C1, created(msg(4, 'mom', 'của mẹ')));
    h.handlers().event(C1, created(msg(3, 'minh')));
    await flush();
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
  });

  it('MSG-43: takes the button away when you scroll down to the end yourself', async () => {
    const h = start({ path: `/c/${C1}`, chats: unreadChats, history });
    await flush();
    h.handlers().event(C1, created(msg(4, 'minh', 'mới')));
    await flush();
    expect(root.querySelector('[data-jump-bottom]')).not.toBeNull();
    root.querySelector('.msgs')!.dispatchEvent(new Event('scroll'));   // jsdom has no layout: every box is "at the bottom"
    await flush();
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
  });

  it('MSG-43: shows no button while you are at the bottom', async () => {
    const h = start({ path: `/c/${C1}`, chats: [withLast(msg(3, 'minh'), { lastReadSeq: 3, unread: 0 })], history });
    await flush();
    h.handlers().event(C1, created(msg(4, 'minh', 'mới')));
    await flush();
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
  });

  describe('the arrow in the corner to the end of the conversation', () => {
    const read = [withLast(msg(3, 'minh'), { lastReadSeq: 3, unread: 0 })];
    const arrow = () => root.querySelector<HTMLButtonElement>('[data-to-end]');
    /** jsdom has no layout: say how long the thread is, how much shows, and where it is scrolled to, and let the page see it scroll. */
    const scrollTo = async (top: number) => {
      const box = root.querySelector<HTMLElement>('.msgs')!;
      Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
      Object.defineProperty(box, 'clientHeight', { value: 300, configurable: true });
      Object.defineProperty(box, 'scrollTop', { value: top, configurable: true, writable: true });
      box.dispatchEvent(new Event('scroll'));
      await flush();
      return box;
    };

    it('MSG-43: is not there while you are at the end', async () => {
      start({ path: `/c/${C1}`, chats: read, history });
      await flush();
      expect(arrow()).toBeNull();
      await scrollTo(650);   // 50 px from the end: still "at the end"
      expect(arrow()).toBeNull();
    });

    it('MSG-43: appears when you read further up, with nothing new, and goes when you are back near the end', async () => {
      start({ path: `/c/${C1}`, chats: read, history });
      await flush();
      await scrollTo(100);
      expect(arrow()).not.toBeNull();
      expect(arrow()!.getAttribute('aria-label')).toBe('Xuống tin mới nhất');
      expect(root.querySelector('[data-jump-bottom]')).toBeNull();   // no count: nothing arrived
      await scrollTo(650);
      expect(arrow()).toBeNull();
    });

    it('MSG-43: takes you to the end when pressed, and goes', async () => {
      start({ path: `/c/${C1}`, chats: read, history });
      await flush();
      const box = await scrollTo(100);
      arrow()!.click();
      await flush();
      expect(box.scrollTop).toBe(1000);
      expect(arrow()).toBeNull();
    });

    it('MSG-43: stays beside the count of new messages, and pressing it clears the count too', async () => {
      const h = start({ path: `/c/${C1}`, chats: read, history });
      await flush();
      await scrollTo(100);
      h.handlers().event(C1, created(msg(4, 'minh', 'mới')));
      await flush();
      expect(arrow()).not.toBeNull();
      expect(root.querySelector('[data-jump-bottom]')).not.toBeNull();
      arrow()!.click();
      await flush();
      expect(root.querySelector('[data-jump-bottom]')).toBeNull();
      expect(arrow()).toBeNull();
    });

  });
});

describe('chat: searching a conversation', () => {
  let layout: ReturnType<typeof fakeLayout>;
  beforeEach(() => { layout = fakeLayout(); });
  afterEach(() => layout.restore());
  const messages = [msg(1, 'minh', 'Tối nay ăn phở'), msg(2, 'mom', 'ok')];
  const hit = (m: ChatMessage): ChatMessage => m;
  const open = (extra: Record<string, unknown> = {}) => start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: messages }, api: extra });
  const toggle = async () => { root.querySelector<HTMLButtonElement>('.th-head button[data-search]')!.click(); await flush(); };
  const ask = async (q: string) => {
    const input = root.querySelector<HTMLInputElement>('.searchbar input')!;
    input.value = q; input.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector<HTMLFormElement>('[data-search-form]')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await flush();
  };

  it('MSG-27: opens a search bar from the header and closes it again', async () => {
    open();
    await flush();
    expect(root.querySelector('.searchbar')).toBeNull();
    await toggle();
    expect(root.querySelector('.searchbar input')).not.toBeNull();
    await toggle();
    expect(root.querySelector('.searchbar')).toBeNull();
  });

  it('MSG-27: asks the server about this conversation and lists who said it, when, and the words', async () => {
    const search = vi.fn(async () => ok({ results: [hit(messages[0]!)] }));
    open({ search });
    await flush();
    await toggle();
    await ask('  phở ');
    expect(search).toHaveBeenCalledWith(C1, 'phở', expect.any(Function));
    const row = root.querySelector('[data-result="id1"]')!;
    expect(text(row)).toContain('Minh');
    expect(text(row)).toContain('Tối nay ăn phở');
  });

  it('MSG-27: says so when nothing was found', async () => {
    open();
    await flush();
    await toggle();
    await ask('xyz');
    expect(root.querySelector('[data-no-results]')).not.toBeNull();
  });

  it('MSG-27: closes the search with the cross inside the field', async () => {
    open();
    await flush();
    await toggle();
    root.querySelector<HTMLButtonElement>('.searchbar [data-close-search]')!.click();
    await flush();
    expect(root.querySelector('.searchbar')).toBeNull();
  });

  it('MSG-27: does not ask for an empty search', async () => {
    const h = open();
    await flush();
    await toggle();
    await ask('   ');
    expect(h.api.search).not.toHaveBeenCalled();
  });

  it('MSG-27: shows what went wrong when the search fails', async () => {
    open({ search: vi.fn(async () => fail('server', 500)) });
    await flush();
    await toggle();
    await ask('phở');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('MSG-27: closes on Escape', async () => {
    open();
    await flush();
    await toggle();
    root.querySelector('.searchbar input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(root.querySelector('.searchbar')).toBeNull();
  });

  it('MSG-27: lets only the newest answer fill the list, even if an older one comes last', async () => {
    const finish: Array<(v: unknown) => void> = [];
    const search = vi.fn(() => new Promise((resolve) => { finish.push(resolve); }));
    open({ search });
    await flush();
    await toggle();
    await ask('một');
    await ask('hai');
    finish[1]!(ok({ results: [hit(messages[1]!)] })); await flush();
    finish[0]!(ok({ results: [hit(messages[0]!)] })); await flush();
    expect(root.querySelector('[data-result="id2"]')).not.toBeNull();
    expect(root.querySelector('[data-result="id1"]')).toBeNull();
  });

  it('MSG-27: searches as you type once typing pauses, from two characters; Enter searches even one', async () => {
    const h = open({ search: vi.fn(async () => ok({ results: [hit(messages[0]!)] })) });
    await flush();
    await toggle();
    const input = root.querySelector<HTMLInputElement>('.searchbar input')!;
    const typing = (q: string) => { input.value = q; input.dispatchEvent(new Event('input', { bubbles: true })); };
    const pauses = h.timers.filter((t) => t.ms === 300);
    typing('p');
    expect(h.timers.filter((t) => t.ms === 300)).toEqual(pauses);   // one character: nothing until Enter
    typing('ph');
    typing('phở');
    const waits = h.timers.filter((t) => t.ms === 300 && t.live);
    expect(waits).toHaveLength(1);   // each key starts the wait again
    expect(h.api.search).not.toHaveBeenCalled();
    waits[0]!.fn();
    await flush();
    expect(h.api.search).toHaveBeenCalledWith(C1, 'phở', expect.any(Function));
    expect(root.querySelector('[data-result="id1"]')).not.toBeNull();
    await ask('ă');
    expect(h.api.search).toHaveBeenLastCalledWith(C1, 'ă', expect.any(Function));
  });

  it('MSG-27: takes the results away when the field is emptied, and an answer still on its way is dropped', async () => {
    const finish: Array<(v: unknown) => void> = [];
    const search = vi.fn(() => new Promise((resolve) => { finish.push(resolve); }));
    open({ search });
    await flush();
    await toggle();
    await ask('phở');
    const input = root.querySelector<HTMLInputElement>('.searchbar input')!;
    input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));
    finish[0]!(ok({ results: [hit(messages[0]!)] })); await flush();
    expect(root.querySelector('[data-result="id1"]')).toBeNull();
    expect(root.querySelector('[data-no-results]')).toBeNull();
  });

  it('MSG-27: shows the words found in bold, whatever their accents', async () => {
    open({ search: vi.fn(async () => ok({ results: [hit(messages[0]!)] })) });
    await flush();
    await toggle();
    await ask('an pho');
    expect([...root.querySelectorAll('[data-result="id1"] mark')].map((m) => m.textContent)).toEqual(['ăn', 'phở']);
  });

  it('MSG-29: takes you to a result that is already on screen, and marks it for a moment', async () => {
    const h = open({ search: vi.fn(async () => ok({ results: [hit(messages[0]!)] })) });
    await flush();
    await toggle();
    await ask('phở');
    root.querySelector<HTMLButtonElement>('[data-result="id1"]')!.click();
    await flush();
    expect(root.querySelector('.searchbar')).toBeNull();
    expect(layout.landed()?.getAttribute('data-msg')).toBe('id1');
    expect(layout.intoView()).toBe(0);
    expect(root.querySelector('[data-msg="id1"]')!.classList.contains('found')).toBe(true);
    h.timers[h.timers.length - 1]!.fn();
    await flush();
    expect(root.querySelector('[data-msg="id1"]')!.classList.contains('found')).toBe(false);
  });

  it('MSG-29: loads everything back to a result that is further back, in one request', async () => {
    const old = msg(1, 'minh', 'xa lắm phở');
    const history = vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: [msg(3, 'minh'), msg(2, 'mom')], hasMore: true, lastSeq: 3 })
      : ok({ messages: [old], hasMore: false, lastSeq: 3 }));
    open({ history, search: vi.fn(async () => ok({ results: [hit(old)] })) });
    await flush();
    expect(root.querySelector('[data-msg="id1"]')).toBeNull();
    await toggle();
    await ask('phở');
    root.querySelector<HTMLButtonElement>('[data-result="id1"]')!.click();
    await flush();
    expect(history).toHaveBeenCalledTimes(2);
    expect(history).toHaveBeenLastCalledWith(C1, 2, 'id1');
    expect(root.querySelector('[data-msg="id1"]')!.classList.contains('found')).toBe(true);
  });

  it('MSG-15: drops a result from the list when you delete that message for yourself', async () => {
    const h = open({ search: vi.fn(async () => ok({ results: [hit(messages[0]!)] })) });
    await flush();
    await toggle();
    await ask('phở');
    h.handlers().hidden(C1, 'id1');
    await flush();
    expect(root.querySelector('[data-result="id1"]')).toBeNull();
  });
});

describe('chat: pinned messages', () => {
  let layout: ReturnType<typeof fakeLayout>;
  beforeEach(() => { layout = fakeLayout(); });
  afterEach(() => layout.restore());
  const messages = [msg(1, 'minh', 'quy tắc nhà'), msg(2, 'mom', 'tin của mẹ'), msg(3, 'minh', 'địa chỉ mới')];
  const open = (extra: Record<string, unknown> = {}) => start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 3 })], history: { [C1]: messages }, api: extra });
  const menuOf = async (id: string) => { root.querySelector(`[data-msg="${id}"] button[data-menu]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await flush(); };

  it('MSG-14: shows nothing when nothing is pinned', async () => {
    open();
    await flush();
    expect(root.querySelector('[data-pinbar]')).toBeNull();
  });

  it('MSG-14: shows the newest pin under the header, and a count when there are more', async () => {
    open({ pins: vi.fn(async () => ok({ pins: [messages[2]!, messages[0]!] })) });
    await flush();
    expect(text(root.querySelector('[data-pin-top]')!)).toContain('địa chỉ mới');
    expect(text(root.querySelector('[data-pin-all]')!)).toContain('2 tin');
    expect(root.querySelector('[data-pinlist]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-pin-all]')!.click();
    await flush();
    expect([...root.querySelectorAll('[data-pin-item]')].map((b) => b.getAttribute('data-pin-item'))).toEqual(['id3', 'id1']);
  });

  it('MSG-14: closes the list when you go to one of the pins in it', async () => {
    open({ pins: vi.fn(async () => ok({ pins: [messages[2]!, messages[0]!] })) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-pin-all]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-pin-item="id1"]')!.click();
    await flush();
    expect(root.querySelector('[data-pinlist]')).toBeNull();
  });

  it('MSG-14: has no list button when only one message is pinned', async () => {
    open({ pins: vi.fn(async () => ok({ pins: [messages[0]!] })) });
    await flush();
    expect(root.querySelector('[data-pin-all]')).toBeNull();
  });

  it('MSG-14: offers "Ghim" on an unpinned message and "Bỏ ghim" on a pinned one', async () => {
    open({ pins: vi.fn(async () => ok({ pins: [messages[0]!] })) });
    await flush();
    await menuOf('id2');
    expect(root.querySelector('button[data-pin]')).not.toBeNull();
    expect(root.querySelector('button[data-unpin]')).toBeNull();
    await menuOf('id1');
    expect(root.querySelector('button[data-unpin]')).not.toBeNull();
    expect(root.querySelector('button[data-pin]')).toBeNull();
  });

  it('MSG-14: pins, then asks for the pins again', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-pin]')!.click();
    await flush();
    expect(h.api.pin).toHaveBeenCalledWith(C1, 'id2');
    expect(h.api.pins).toHaveBeenCalledTimes(2);
  });

  it('MSG-14: unpins the same way', async () => {
    const h = open({ pins: vi.fn(async () => ok({ pins: [messages[0]!] })) });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-unpin]')!.click();
    await flush();
    expect(h.api.unpin).toHaveBeenCalledWith(C1, 'id1');
  });

  it('MSG-14: says why when pinning is refused, for instance at the limit of three', async () => {
    open({ pin: vi.fn(async () => fail('pin_limit', 409)) });
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-pin]')!.click();
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('tối đa 3');
  });

  it('MSG-14: asks for the pins again when the server says they changed, but only for a conversation that is open', async () => {
    const h = open();
    await flush();
    const calls = h.api.pins.mock.calls.length;
    h.handlers().pins(C1);
    await flush();
    expect(h.api.pins.mock.calls.length).toBe(calls + 1);
    h.handlers().pins(C2);
    await flush();
    expect(h.api.pins.mock.calls.length).toBe(calls + 1);
  });

  it('MSG-29: takes you to the pinned message and marks it for a moment', async () => {
    open({ pins: vi.fn(async () => ok({ pins: [messages[0]!] })) });
    await flush();
    root.querySelector<HTMLElement>('.msgs')!.scrollTop = 500;   // read further down: the jump is from here
    root.querySelector<HTMLButtonElement>('[data-pin-top]')!.click();
    await flush();
    expect(layout.landed()?.getAttribute('data-msg')).toBe('id1');
    expect(layout.intoView()).toBe(0);
    expect(root.querySelector('[data-msg="id1"]')!.classList.contains('found')).toBe(true);
  });

  it('MSG-29: loads everything back to a pinned message that is further back, in one request', async () => {
    const old = msg(1, 'minh', 'xa lắm');
    const history = vi.fn(async (_id: string, before?: number) => before === undefined
      ? ok({ messages: [msg(3, 'minh'), msg(2, 'mom')], hasMore: true, lastSeq: 3 })
      : ok({ messages: [old], hasMore: false, lastSeq: 3 }));
    open({ history, pins: vi.fn(async () => ok({ pins: [old] })) });
    await flush();
    expect(root.querySelector('[data-msg="id1"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-pin-top]')!.click();
    await flush();
    expect(history).toHaveBeenCalledTimes(2);
    expect(history).toHaveBeenLastCalledWith(C1, 2, 'id1');
    expect(root.querySelector('[data-msg="id1"]')!.classList.contains('found')).toBe(true);
  });
});

describe('chat: mentions', () => {
  const G = '44444444-4444-4444-8444-444444444444';
  const group = (extra: Partial<Conversation> = {}): Conversation => ({ id: G, kind: 'group', title: 'Nhóm nhà', peer: null, lastSeq: 2, lastReadSeq: 2, unread: 0, lastMessage: null, memberCount: 3, ...extra });
  const person = (id: string, displayName: string, isMe = false) => ({ id, displayName, isMe, isFriend: false, gomId: null, request: 'none' as const, role: 'member' as const });
  const members = [person('u-mom', 'Mẹ', true), person('u-minh', 'Minh'), person('u-lan', 'Lan Đào')];
  const open = (messages: ChatMessage[] = [msg(1, 'minh', 'chào cả nhà', at(10), G)], chats: Conversation[] = [group()], api: Record<string, unknown> = {}) =>
    start({ path: `/c/${G}`, chats, history: { [G]: messages }, api: { groupMembers: vi.fn(async () => ok(members)), person: vi.fn(async () => ok({ id: 'u-lan', displayName: 'Lan Đào', gomId: null, friend: 'none', commonGroups: [] })), ...api } });
  const field = () => root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
  const typeAt = async (value: string, caret = value.length) => {
    const f = field();
    f.value = value;
    f.setSelectionRange(caret, caret);
    f.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
  };
  const choices = () => [...root.querySelectorAll('[data-mention-pick]')].map((b) => b.getAttribute('data-mention-pick'));
  const press = async (key: string) => { field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await flush(); };

  it('MSG-23: opens a list when "@" starts a word in a group: "everyone" first, then the other members', async () => {
    open();
    await flush();
    await typeAt('@');
    expect(choices()).toEqual(['all', 'u-minh', 'u-lan']);   // not yourself
    expect(root.querySelector('[data-mention-list]')!.getAttribute('aria-label')).toBe('Nhắc đến ai đó');
    expect(text(root.querySelector('[data-mention-pick="all"]')!)).toContain('Báo cho cả nhóm');
  });

  it('MSG-23: narrows the list as you type, with no accents or capitals needed', async () => {
    open();
    await flush();
    await typeAt('ơi @DAO');
    expect(choices()).toEqual(['u-lan']);
    await typeAt('ơi @mi');
    expect(choices()).toEqual(['u-minh']);
    await typeAt('ơi @al');
    expect(choices()).toEqual(['all']);
  });

  it('MSG-23: opens only for an "@" that begins a word, with the name straight after it', async () => {
    open();
    await flush();
    await typeAt('mail a@');
    expect(choices()).toEqual([]);
    await typeAt('@ ');
    expect(choices()).toEqual([]);
    await typeAt('xin chào, @');
    expect(choices()).toHaveLength(3);
    await typeAt('(@');
    expect(choices()).toHaveLength(3);
  });

  it('MSG-23: opens in no one-to-one chat', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: [msg(1, 'minh')] }, api: {} });
    await flush();
    await typeAt('@');
    expect(root.querySelector('[data-mention-list]')).toBeNull();
  });

  it('MSG-23: puts "@" and the name where the "@" was when one is chosen, and sends that member with the message', async () => {
    const h = open();
    await flush();
    await typeAt('ơi @Mi nhé', 'ơi @Mi'.length);
    root.querySelector<HTMLButtonElement>('[data-mention-pick="u-minh"]')!.click();
    await flush();
    expect(field().value).toBe('ơi @Minh  nhé');
    expect(root.querySelector('[data-mention-list]')).toBeNull();
    expect(field().selectionStart).toBe('ơi @Minh '.length);
    field().form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(h.api.send).toHaveBeenCalledWith(G, expect.any(String), 'ơi @Minh  nhé', undefined, undefined, ['u-minh']);
  });

  it('MSG-23: chooses with the keyboard: the arrows move, Enter takes, Escape closes', async () => {
    open();
    await flush();
    await typeAt('@');
    await press('ArrowDown');
    expect(root.querySelector('.mi-pick.sel')!.getAttribute('data-mention-pick')).toBe('u-minh');
    await press('ArrowDown'); await press('ArrowDown');
    expect(root.querySelector('.mi-pick.sel')!.getAttribute('data-mention-pick')).toBe('all');   // round again
    await press('ArrowUp');
    expect(root.querySelector('.mi-pick.sel')!.getAttribute('data-mention-pick')).toBe('u-lan');
    await press('Enter');
    expect(field().value).toBe('@Lan Đào ');
    await typeAt('@');
    await press('Escape');
    expect(root.querySelector('[data-mention-list]')).toBeNull();
  });

  it('MSG-23: inserts "@all" for the everyone row, and sends no member for it', async () => {
    const h = open();
    await flush();
    await typeAt('@');
    root.querySelector<HTMLButtonElement>('[data-mention-pick="all"]')!.click();
    await flush();
    expect(field().value).toBe('@all ');
    field().form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(h.api.send).toHaveBeenCalledWith(G, expect.any(String), '@all', undefined);
  });

  it('MSG-23: sends no member whose name was taken out of the words again', async () => {
    const h = open();
    await flush();
    await typeAt('@');
    root.querySelector<HTMLButtonElement>('[data-mention-pick="u-minh"]')!.click();
    await flush();
    await typeAt('thôi, không nhắc nữa');
    field().form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(h.api.send).toHaveBeenCalledWith(G, expect.any(String), 'thôi, không nhắc nữa', undefined);
  });

  it('MSG-23: keeps the mentions of a message you change, and sends the change with them', async () => {
    const mine = { ...msg(1, 'mom', '@Minh ơi', at(10), G), mentions: ['u-minh'] };
    const h = open([mine]);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    await typeAt('@Minh ơi, đến chưa');
    field().form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(h.api.edit).toHaveBeenCalledWith(G, 'id1', '@Minh ơi, đến chưa', ['u-minh']);
  });

  it('MSG-23: lights a mention of you, outlines the message, and makes someone else\'s a name that opens their card', async () => {
    const h = open([
      { ...msg(1, 'minh', 'ơi @Mẹ xem nhé', at(10), G), mentions: ['u-mom'] },
      { ...msg(2, 'minh', 'còn @Lan Đào thì sao', at(10), G), mentions: ['u-lan'] },
    ]);
    await flush();
    const mine = root.querySelector('[data-msg="id1"]')!;
    expect(mine.classList.contains('mentioned')).toBe(true);
    expect(text(mine.querySelector('[data-mention-me]')!)).toBe('@Mẹ');
    const other = root.querySelector('[data-msg="id2"]')!;
    expect(other.classList.contains('mentioned')).toBe(false);
    expect(other.querySelector('[data-mention-me]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-msg="id2"] [data-mention="u-lan"]')!.click();
    await flush();
    expect(h.api.person).toHaveBeenCalledWith('u-lan');
  });

  it('MSG-23: lights "@all" for everyone but the writer, and leaves plain a name that is no longer a member or no longer matches', async () => {
    open([
      { ...msg(1, 'minh', '@all họp tối nay', at(10), G), mentionsAll: true },
      { ...msg(2, 'mom', '@all ăn cơm', at(10), G), mentionsAll: true },
      { ...msg(3, 'minh', 'ơi @Cũ Tên', at(10), G), mentions: ['u-gone'] },
    ]);
    await flush();
    expect(root.querySelector('[data-msg="id1"]')!.classList.contains('mentioned')).toBe(true);
    expect(root.querySelector('[data-msg="id1"] [data-mention-me]')).not.toBeNull();
    expect(root.querySelector('[data-msg="id2"]')!.classList.contains('mentioned')).toBe(false);   // your own
    expect(root.querySelector('[data-msg="id3"] .mention')).toBeNull();
    expect(text(root.querySelector('[data-msg="id3"] .txt')!)).toContain('@Cũ Tên');
  });

  it('MSG-23: does not light a name that is only part of a longer word', async () => {
    open([{ ...msg(1, 'minh', '@Mẹo hay, a@Mẹ.com', at(10), G), mentions: ['u-mom'] }]);
    await flush();
    expect(root.querySelector('[data-msg="id1"] .mention')).toBeNull();
  });

  it('MSG-26: marks the list with an "@" beside the unread count until the chat is read', async () => {
    start({ path: '/', chats: [group({ unread: 3, lastReadSeq: 0, mentioned: true, firstMentionSeq: 2, firstMentionId: 'id2' })], history: { [G]: [msg(1, 'minh', 'a', at(10), G), msg(2, 'minh', 'b', at(10), G)] }, api: {} });
    await flush();
    expect(root.querySelector(`[data-chat="${G}"] [data-mentioned]`)).not.toBeNull();
    expect(root.querySelector(`[data-chat="${G}"] .badge:not(.at)`)).not.toBeNull();
  });

  it('MSG-26: marks the list for a mention that arrives in a chat that is not open, and not for one that does not name you', async () => {
    const h = start({ path: '/', chats: [group({ lastSeq: 1 })], history: {}, api: {} });
    await flush();
    h.handlers().event(G, created({ ...msg(2, 'minh', 'xin chào', at(10), G) }));
    await flush();
    expect(root.querySelector(`[data-chat="${G}"] [data-mentioned]`)).toBeNull();
    h.handlers().event(G, created({ ...msg(3, 'minh', '@Mẹ ơi', at(10), G), mentions: ['u-mom'] }));
    await flush();
    expect(root.querySelector(`[data-chat="${G}"] [data-mentioned]`)).not.toBeNull();
  });

  it('MSG-26: opens at a chat with an unread mention with an arrow that takes you to it, once, and the list mark goes with reading', async () => {
    const h = open([msg(1, 'minh', 'a', at(10), G), { ...msg(2, 'minh', '@Mẹ ơi', at(10), G), mentions: ['u-mom'] }, msg(3, 'minh', 'c', at(10), G)],
      [group({ lastSeq: 3, lastReadSeq: 0, unread: 3, mentioned: true, firstMentionSeq: 2, firstMentionId: 'id2' })]);
    await flush();
    const arrow = root.querySelector<HTMLButtonElement>('[data-to-mention]')!;
    expect(arrow).not.toBeNull();
    expect(arrow.getAttribute('aria-label')).toBe('Đến tin nhắn có nhắc đến bạn');
    arrow.click();
    await flush();
    expect(root.querySelector('[data-to-mention]')).toBeNull();
    expect(root.querySelector('[data-msg="id2"]')!.classList.contains('found')).toBe(true);
    expect(h.api.markRead).toHaveBeenCalled();
    expect(root.querySelector(`[data-chat="${G}"] [data-mentioned]`)).toBeNull();   // read now: the list's mark is gone
  });

  it('MSG-26: shows no arrow when the chat has no unread mention', async () => {
    open();
    await flush();
    expect(root.querySelector('[data-to-mention]')).toBeNull();
  });
});

describe('chat: who is typing', () => {
  const base = [msg(1, 'minh', 'tin của Minh')];
  const open = (kind: 'direct' | 'group' = 'group', meExtra: Record<string, unknown> = {}) => {
    const chats = [chat(C1, 'Minh', { lastSeq: 1, kind })];
    return start({ path: `/c/${C1}`, chats, history: { [C1]: base }, api: { me: vi.fn(async () => ok({ ...me, ...meExtra })) } });
  };
  const line = () => root.querySelector('[data-typing]')!;
  const typing = (h: Harness, name: string, id = `u-${name}`) => h.handlers().typing?.(C1, id, name);
  const field = () => root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
  const type = (text: string) => { const f = field(); f.value = text; f.dispatchEvent(new Event('input', { bubbles: true })); };

  it('MSG-22: shows who is typing in a group, in the order they began, above the message field', async () => {
    const h = open();
    await flush();
    expect(text(line())).toBe('');
    typing(h, 'Bảo'); typing(h, 'Mai');
    await flush();
    expect(text(line())).toBe('Bảo, Mai đang nhập…');
    expect(line().compareDocumentPosition(root.querySelector('.composer')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    typing(h, 'Bảo');   // a repeat keeps its place
    await flush();
    expect(text(line())).toBe('Bảo, Mai đang nhập…');
  });

  it('MSG-22: gives at most three names, then how many more', async () => {
    const h = open();
    await flush();
    for (const n of ['Bảo', 'Mai', 'Lan']) typing(h, n);
    await flush();
    expect(text(line())).toBe('Bảo, Mai, Lan đang nhập…');
    typing(h, 'Hà'); typing(h, 'Sơn');
    await flush();
    expect(text(line())).toBe('Bảo, Mai, Lan và 2 người khác đang nhập…');
  });

  it('MSG-22: says only "đang nhập…" in a one-to-one chat, where the header names them', async () => {
    const h = open('direct');
    await flush();
    typing(h, 'Minh');
    await flush();
    expect(text(line())).toBe('đang nhập…');
  });

  it('MSG-22: stops showing someone after five seconds with no sign, and a new sign starts the five again', async () => {
    const h = open();
    await flush();
    typing(h, 'Bảo');
    await flush();
    const first = h.timers.filter((t) => t.ms === 5000 && t.live);
    expect(first).toHaveLength(1);
    typing(h, 'Bảo');                       // the timer is replaced, not added to
    expect(h.timers.filter((t) => t.ms === 5000 && t.live)).toHaveLength(1);
    expect(first[0]!.live).toBe(false);
    h.timers.filter((t) => t.ms === 5000 && t.live)[0]!.fn();
    await flush();
    expect(text(line())).toBe('');
  });

  it('MSG-22: stops showing someone the moment their message arrives', async () => {
    const h = open();
    await flush();
    typing(h, 'Minh', 'u-minh');
    await flush();
    expect(text(line())).not.toBe('');
    h.handlers().event(C1, { seq: 2, kind: 'created', message: msg(2, 'minh', 'xong rồi') });
    await flush();
    expect(text(line())).toBe('');
  });

  it('MSG-22: ignores your own typing, and shows nothing for a conversation that is not open', async () => {
    const h = open();
    await flush();
    typing(h, 'Mẹ', 'u-mom');
    h.handlers().typing?.('another-chat', 'u-x', 'Xa');
    await flush();
    expect(text(line())).toBe('');
  });

  it('MSG-22: shows nothing, and keeps no room for it, when you have turned read receipts off', async () => {
    const h = open('group', { readReceipts: false });
    await flush();
    typing(h, 'Bảo');
    await flush();
    expect(root.querySelector('[data-typing]')).toBeNull();
  });

  it('MSG-22: tells the others that you are typing, at most every three seconds, and not for an empty field', async () => {
    const h = open();
    await flush();
    type('');
    expect(h.live.typing).not.toHaveBeenCalled();
    type('x');
    expect(h.live.typing).toHaveBeenCalledWith(C1);
    type('xy'); type('xyz');
    expect(h.live.typing).toHaveBeenCalledTimes(1);
    later.ms = 3000;
    type('xyzw');
    expect(h.live.typing).toHaveBeenCalledTimes(2);
  });

  it('MSG-22: does not say you are typing with read receipts off', async () => {
    const h = open('group', { readReceipts: false });
    await flush();
    type('x');
    expect(h.live.typing).not.toHaveBeenCalled();
  });

  it('MSG-22: does not say you are typing while you change a sent message', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1, kind: 'group' })], history: { [C1]: [msg(1, 'mom', 'của mình')] }, api: {} });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    type('đã sửa');
    expect(h.live.typing).not.toHaveBeenCalled();
  });
});

describe('chat: swipe to reply on a phone', () => {
  const base = [msg(1, 'minh', 'tin của Minh'), msg(2, 'mom', 'tin của mẹ')];
  const open = (coarse = true) => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: base }, api: {} });
    h.coarse.value = coarse;
    return h;
  };
  const bub = (id: string) => root.querySelector(`[data-msg="${id}"] .bub`)!;
  const rowOf = (id: string) => root.querySelector<HTMLElement>(`[data-msg="${id}"]`)!;
  const at = (type: string, x: number, y = 100, pointerType = 'touch') =>
    Object.assign(new Event(type, { bubbles: true }), { pointerType, clientX: x, clientY: y });
  const drag = (id: string, dx: number, dy = 0, lift = true) => {
    bub(id).dispatchEvent(at('pointerdown', 200));
    for (let i = 1; i <= 10; i++) bub(id).dispatchEvent(at('pointermove', 200 + dx * i / 10, 100 + dy * i / 10));
    if (lift) bub(id).dispatchEvent(at('pointerup', 200 + dx, 100 + dy));
  };
  const replying = () => root.querySelector('[data-replybar]');

  it('MSG-31: replies to someone else\'s message dragged right past the ready distance', async () => {
    open();
    await flush();
    drag('id1', 80);
    await flush();
    expect(replying()).not.toBeNull();
    expect(text(replying()!)).toContain('tin của Minh');
  });

  it('MSG-31: replies to your own message dragged left', async () => {
    open();
    await flush();
    drag('id2', -80);
    await flush();
    expect(replying()).not.toBeNull();
    expect(text(replying()!)).toContain('tin của mẹ');
  });

  it('MSG-31: does not reply when it is let go before the ready distance', async () => {
    open();
    await flush();
    drag('id1', 40);
    await flush();
    expect(replying()).toBeNull();
    expect(rowOf('id1').classList.contains('swiping')).toBe(false);
  });

  it('MSG-31: does not reply for a drag the wrong way, or one that is mostly up or down (a scroll)', async () => {
    open();
    await flush();
    drag('id1', -90);
    drag('id2', 90);
    await flush();
    expect(replying()).toBeNull();
    drag('id1', 90, 120, false);   // far enough across, but further down: a scroll, so the row stays put
    expect(rowOf('id1').classList.contains('swiping')).toBe(false);
    bub('id1').dispatchEvent(at('pointerup', 290, 220));
    await flush();
    expect(replying()).toBeNull();
  });

  it('MSG-31: moves the row with the finger while dragged, shows the arrow, and leaves nothing behind after', async () => {
    open();
    await flush();
    drag('id1', 50, 0, false);
    const row = rowOf('id1');
    expect(row.classList.contains('swiping')).toBe(true);
    expect(row.style.getPropertyValue('--swipe')).toBe('50px');
    expect(row.hasAttribute('data-swipe-ready')).toBe(false);
    bub('id1').dispatchEvent(at('pointermove', 280));
    expect(row.hasAttribute('data-swipe-ready')).toBe(true);
    bub('id1').dispatchEvent(at('pointerup', 280));
    expect(row.classList.contains('swiping')).toBe(false);
    expect(row.style.getPropertyValue('--swipe')).toBe('');
    expect(row.hasAttribute('data-swipe-ready')).toBe(false);
  });

  it('MSG-31: a touch the browser takes away (it began scrolling) replies to nothing', async () => {
    open();
    await flush();
    drag('id1', 90, 0, false);
    bub('id1').dispatchEvent(at('pointercancel', 290));
    await flush();
    expect(replying()).toBeNull();
    expect(rowOf('id1').classList.contains('swiping')).toBe(false);
  });

  it('MSG-31: a drag that starts on a voice message\'s slider seeks, and starts no reply', async () => {
    const voice = { id: 'v1', kind: 'file' as const, name: 'Ghi âm.wav', size: 4, width: null, height: null, audio: true };
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: [{ ...base[0]!, body: '', attachments: [voice] }, base[1]!] } });
    h.coarse.value = true;
    await flush();
    const seek = root.querySelector('[data-msg="id1"] [data-audio-seek]')!;
    seek.dispatchEvent(at('pointerdown', 200));
    seek.dispatchEvent(at('pointermove', 290));
    seek.dispatchEvent(at('pointerup', 290));
    await flush();
    expect(root.querySelector('[data-replybar]')).toBeNull();
    expect(root.querySelector('.mrow.swiping')).toBeNull();
  });

  it('MSG-31: is for a phone only: a mouse, or a screen with no touch, drags nothing', async () => {
    open();
    await flush();
    bub('id1').dispatchEvent(at('pointerdown', 200, 100, 'mouse'));
    for (let i = 1; i <= 10; i++) bub('id1').dispatchEvent(at('pointermove', 200 + 9 * i, 100, 'mouse'));
    bub('id1').dispatchEvent(at('pointerup', 290, 100, 'mouse'));
    await flush();
    expect(replying()).toBeNull();
    expect(root.querySelector('.swipe-ico')).not.toBeNull();   // drawn, but only shown while dragged
  });

  it('MSG-31: draws no arrow where there is no touch screen, and does nothing there', async () => {
    open(false);
    await flush();
    expect(root.querySelector('.swipe-ico')).toBeNull();
    drag('id1', 90);
    await flush();
    expect(replying()).toBeNull();
  });

  it('MSG-31: a drag is not also a long press or a double tap', async () => {
    const h = open();
    await flush();
    bub('id1').dispatchEvent(at('pointerdown', 200));
    const timer = h.timers[h.timers.length - 1]!;
    for (let i = 1; i <= 10; i++) bub('id1').dispatchEvent(at('pointermove', 200 + 9 * i));
    expect(timer.live).toBe(false);   // the hold was cancelled by the drag
    bub('id1').dispatchEvent(at('pointerup', 290));
    await flush();
    expect(h.api.react).not.toHaveBeenCalled();
  });
});

describe('chat: reactions', () => {
  const minhReacts = (emoji: string, who = [{ id: 'u-minh', displayName: 'Minh' }]) => ({ emoji, users: who });
  const base = [msg(1, 'minh', 'tin của Minh'), msg(2, 'mom', 'tin của mẹ')];
  const open = (extra: Record<string, unknown> = {}, messages: ChatMessage[] = base) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2, lastMessage: { seq: 2, body: 'tin của mẹ', createdAt: at(10, 2), sender: { id: 'u-mom', displayName: 'Mẹ' } } })], history: { [C1]: messages }, api: extra });
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;
  const menuOf = async (id: string) => { row(id).querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush(); };

  it('MSG-33: shows each emoji under a message with how many chose it, and who', async () => {
    open({}, [{ ...base[0]!, reactions: [minhReacts('👍', [{ id: 'u-minh', displayName: 'Minh' }, { id: 'u-lan', displayName: 'Lan' }]), minhReacts('❤️')] }, base[1]!]);
    await flush();
    const chips = [...root.querySelectorAll('[data-chip]')];
    expect(chips.map((c) => c.getAttribute('data-chip'))).toEqual(['👍', '❤️']);
    expect(text(chips[0]!)).toContain('2');
    expect(chips[0]!.getAttribute('aria-label')).toBe('👍: Minh, Lan');
  });

  it('MSG-33: marks your own reaction and names you "Bạn" for a screen reader', async () => {
    open({}, [{ ...base[0]!, reactions: [minhReacts('👍', [{ id: 'u-mom', displayName: 'Mẹ' }, { id: 'u-minh', displayName: 'Minh' }])] }, base[1]!]);
    await flush();
    const chip = root.querySelector('[data-chip="👍"]')!;
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(chip.getAttribute('aria-label')).toBe('👍: Bạn, Minh');
  });

  it('MSG-33: shows no chips on a message with none, or one taken back', async () => {
    open({}, [{ ...base[0]!, reactions: [] }, { ...base[1]!, deleted: true, reactions: [minhReacts('👍')] }]);
    await flush();
    expect(root.querySelector('[data-chip]')).toBeNull();
  });

  it('MSG-13: offers the six emoji in the menu and sends the one chosen', async () => {
    const h = open();
    await flush();
    await menuOf('id1');
    expect([...root.querySelectorAll('[data-react]')].map((b) => b.getAttribute('data-react'))).toEqual(['👍', '❤️', '😆', '😮', '😢', '😡']);
    root.querySelector<HTMLButtonElement>('[data-react="😆"]')!.click();
    await flush();
    expect(h.api.react).toHaveBeenCalledWith(C1, 'id1', '😆');
    expect(root.querySelector('.menu')).toBeNull();
  });

  it('MSG-13: chooses an emoji by tapping a chip you have not chosen, and takes yours back by tapping it again', async () => {
    const h = open({}, [{ ...base[0]!, reactions: [minhReacts('👍'), minhReacts('❤️', [{ id: 'u-mom', displayName: 'Mẹ' }])] }, base[1]!]);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-chip="👍"]')!.click();
    await flush();
    expect(h.api.react).toHaveBeenCalledWith(C1, 'id1', '👍');
    root.querySelector<HTMLButtonElement>('[data-chip="❤️"]')!.click();
    await flush();
    expect(h.api.unreact).toHaveBeenCalledWith(C1, 'id1');
  });

  describe('who reacted', () => {
    const two = () => [{ ...base[0]!, reactions: [minhReacts('👍', [{ id: 'u-mom', displayName: 'Mẹ' }, { id: 'u-minh', displayName: 'Minh' }]), minhReacts('❤️')] }, base[1]!];
    const card = (emoji: string) => root.querySelector(`[data-chip="${emoji}"]`)!.closest('.chipbox')!.querySelector('.who-pop');

    it('MSG-33: keeps beside each chip a card with that emoji, how many, and each name in order, you as "Bạn"', async () => {
      open({}, two());
      await flush();
      const c = card('👍')!;
      expect(c).not.toBeNull();
      expect(text(c.querySelector('.who-head')!)).toBe('👍2');
      expect([...c.querySelectorAll('li')].map((li) => text(li))).toEqual(['MBạnNhấp để gỡ', 'MMinh']);
      expect(c.getAttribute('aria-hidden')).toBe('true');   // the chip's own label already names them
      expect(c.hasAttribute('data-open')).toBe(false);
      expect(text(card('❤️')!.querySelector('ul')!)).toContain('Minh');
    });

    describe('where the card opens', () => {
      /** jsdom has no layout: the card is 160 wide and 50 tall, the pane is the stated box, the screen is 1200 wide. */
      const laidOut = (pane: { left: number; right: number }, card: { left: number; right: number }) => {
        vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
          const box = this.classList.contains('who-pop') ? { ...card, top: 200, bottom: 250 } : this.classList.contains('msgs') ? { ...pane, top: 0, bottom: 800 } : { left: 0, right: 0, top: 0, bottom: 0 };
          return { ...box, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top, toJSON: () => ({}) };
        });
      };
      const hover = async () => {
        open({}, two());
        await flush();
        card('👍')!.closest('.chipbox')!.dispatchEvent(new PointerEvent('pointerenter'));
      };

      it('MSG-33: opens on the chip\'s other side when its own side would be cut off by the pane\'s edge, though still on the screen', async () => {
        laidOut({ left: 360, right: 1026 }, { left: 325, right: 485 });   // the list beside the pane takes the first 360
        await hover();
        expect(card('👍')!.hasAttribute('data-flip')).toBe(true);
      });

      it('MSG-33: opens on the chip\'s own side when the pane has room for it', async () => {
        laidOut({ left: 360, right: 1026 }, { left: 400, right: 560 });
        await hover();
        expect(card('👍')!.hasAttribute('data-flip')).toBe(false);
      });

      it('MSG-33: opens on the other side when its own would leave the pane at the right, as the info pane takes the rest', async () => {
        laidOut({ left: 360, right: 1026 }, { left: 900, right: 1060 });
        await hover();
        expect(card('👍')!.hasAttribute('data-flip')).toBe(true);
      });
    });

    it('MSG-33: with a mouse, a click on a chip still chooses or takes back, and opens no card', async () => {
      const h = open({}, two());
      await flush();
      root.querySelector<HTMLButtonElement>('[data-chip="❤️"]')!.click();
      await flush();
      expect(h.api.react).toHaveBeenCalledWith(C1, 'id1', '❤️');
      expect(root.querySelector('.who-pop[data-open]')).toBeNull();
    });

    it('MSG-33: with a finger, a tap on a chip opens its card and chooses nothing; a press anywhere else closes it', async () => {
      const h = open({}, two());
      h.coarse.value = true;
      await flush();
      root.querySelector<HTMLButtonElement>('[data-chip="👍"]')!.click();
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
      expect(h.api.unreact).not.toHaveBeenCalled();
      expect(card('👍')!.hasAttribute('data-open')).toBe(true);
      expect(card('❤️')!.hasAttribute('data-open')).toBe(false);
      row('id2').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await flush();
      expect(root.querySelector('.who-pop[data-open]')).toBeNull();
      root.querySelector<HTMLButtonElement>('[data-chip="👍"]')!.click();   // and it opens again: nothing left behind
      await flush();
      expect(card('👍')!.hasAttribute('data-open')).toBe(true);
    });

    it('MSG-33: with a finger, a tap on another chip moves the card there, and a second tap on the same chip closes it', async () => {
      const h = open({}, two());
      h.coarse.value = true;
      await flush();
      root.querySelector<HTMLButtonElement>('[data-chip="👍"]')!.click();
      await flush();
      root.querySelector<HTMLButtonElement>('[data-chip="❤️"]')!.click();
      await flush();
      expect(card('👍')!.hasAttribute('data-open')).toBe(false);
      expect(card('❤️')!.hasAttribute('data-open')).toBe(true);
      root.querySelector<HTMLButtonElement>('[data-chip="❤️"]')!.click();
      await flush();
      expect(root.querySelector('.who-pop[data-open]')).toBeNull();
    });

    it('MSG-33: says under your own name how to take your reaction back, "Nhấp để gỡ" for a mouse, and nothing under others', async () => {
      open({}, two());
      await flush();
      expect(text(card('👍')!.querySelector('li.own .rm')!)).toBe('Nhấp để gỡ');
      expect(card('👍')!.querySelectorAll('.rm')).toHaveLength(1);
      expect(card('❤️')!.querySelector('.rm')).toBeNull();   // you did not choose it
    });

    it('MSG-33: says "Chạm để gỡ" instead for a finger', async () => {
      const h = open({}, two());
      h.coarse.value = true;
      await flush();
      expect(text(card('👍')!.querySelector('li.own .rm')!)).toBe('Chạm để gỡ');
    });

    it('MSG-33: with a mouse, pressing your own row in the card takes your reaction back', async () => {
      const h = open({}, two());
      await flush();
      card('👍')!.querySelector<HTMLElement>('li.own')!.click();
      await flush();
      expect(h.api.unreact).toHaveBeenCalledWith(C1, 'id1');
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-33: with a finger, pressing your own row takes your reaction back and closes the card; someone else\'s row does nothing', async () => {
      const h = open({}, two());
      h.coarse.value = true;
      await flush();
      root.querySelector<HTMLButtonElement>('[data-chip="👍"]')!.click();
      await flush();
      [...card('👍')!.querySelectorAll<HTMLElement>('li')].find((li) => !li.classList.contains('own'))!.click();
      await flush();
      expect(h.api.unreact).not.toHaveBeenCalled();
      expect(card('👍')!.hasAttribute('data-open')).toBe(true);
      card('👍')!.querySelector<HTMLElement>('li.own')!.click();
      await flush();
      expect(h.api.unreact).toHaveBeenCalledWith(C1, 'id1');
      expect(root.querySelector('.who-pop[data-open]')).toBeNull();
    });

    it('MSG-33: closes an open card on Escape', async () => {
      const h = open({}, two());
      h.coarse.value = true;
      await flush();
      const chip = root.querySelector<HTMLButtonElement>('[data-chip="👍"]')!;
      chip.click();
      await flush();
      expect(card('👍')!.hasAttribute('data-open')).toBe(true);
      chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush();
      expect(root.querySelector('.who-pop[data-open]')).toBeNull();
    });

    it('MSG-33: hides a hover card on Escape until the pointer or focus leaves the chip', async () => {
      open({}, two());
      await flush();
      const box = root.querySelector('[data-chip="👍"]')!.closest<HTMLElement>('.chipbox')!;
      box.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(box.hasAttribute('data-hush')).toBe(true);
      box.dispatchEvent(new PointerEvent('pointerleave'));
      expect(box.hasAttribute('data-hush')).toBe(false);
    });
  });

  describe('a double tap with a finger', () => {
    const touch = (target: Element, type: 'pointerdown' | 'pointerup', pointerType = 'touch') =>
      target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerType, clientX: 100, clientY: 100 }));
    const bub = (id: string) => row(id).querySelector('.bub')!;
    const tap = (target: Element, pointerType = 'touch') => { touch(target, 'pointerdown', pointerType); touch(target, 'pointerup', pointerType); };

    it('MSG-31: hearts the message', async () => {
      const h = open();
      await flush();
      tap(bub('id1'));
      later.ms = 200;
      tap(bub('id1'));
      await flush();
      expect(h.api.react).toHaveBeenCalledTimes(1);
      expect(h.api.react).toHaveBeenCalledWith(C1, 'id1', '❤️');
    });

    it('MSG-31: does nothing for one tap, or for two that are too far apart', async () => {
      const h = open();
      await flush();
      tap(bub('id1'));
      later.ms = 301;
      tap(bub('id1'));
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-31: does nothing for a tap on one message and then on another', async () => {
      const h = open();
      await flush();
      tap(bub('id1'));
      tap(bub('id2'));
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-31: replaces another reaction of yours, and never takes the heart back', async () => {
      const h = open({}, [{ ...base[0]!, reactions: [minhReacts('👍', [{ id: 'u-minh', displayName: 'Minh' }])] }, base[1]!]);
      await flush();
      tap(bub('id1')); tap(bub('id1'));
      await flush();
      expect(h.api.react).toHaveBeenCalledWith(C1, 'id1', '❤️');
      h.api.react.mockClear();
      const hearted = open({}, [{ ...base[0]!, reactions: [minhReacts('❤️', [{ id: 'u-mom', displayName: 'Mẹ' }, { id: 'u-minh', displayName: 'Minh' }])] }, base[1]!]);
      await flush();
      tap(bub('id1')); tap(bub('id1'));
      await flush();
      expect(hearted.api.react).not.toHaveBeenCalled();
      expect(hearted.api.unreact).not.toHaveBeenCalled();
    });

    it('MSG-31: leaves a tap with a meaning of its own alone: a link, a button', async () => {
      const h = open({}, [{ ...base[0]!, body: 'xem https://example.com/a nhé' }, base[1]!]);
      await flush();
      const link = row('id1').querySelector('a')!;
      expect(link).not.toBeNull();
      tap(link); tap(link);
      tap(row('id1').querySelector('button[data-sender], .bub')!); // a plain tap after them is only a first tap
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-31: does not count on a voice message\'s name, time or slider', async () => {
      const h = open({}, [{ ...base[0]!, body: '', attachments: [{ id: 'v1', kind: 'file', name: 'Ghi âm.wav', size: 4, width: null, height: null, audio: true }] }, base[1]!]);
      await flush();
      for (const part of ['b', 'small', 'input']) {
        const target = row('id1').querySelector(`[data-audio] ${part}`)!;
        tap(target); tap(target);
      }
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-31: is for a finger only, not a mouse', async () => {
      const h = open();
      await flush();
      tap(bub('id1'), 'mouse'); tap(bub('id1'), 'mouse');
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-31: does not count a hold (the menu opened) as a tap', async () => {
      const h = open();
      await flush();
      touch(bub('id1'), 'pointerdown');
      h.timers[h.timers.length - 1]!.fn();   // 450 ms passed: the menu is open
      touch(bub('id1'), 'pointerup');
      tap(bub('id1'));
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });

    it('MSG-31: does not heart a message that is not there yet or was taken back', async () => {
      const h = open({ send: vi.fn(async () => fail('network', 0)) }, [{ ...base[0]!, deleted: true, body: '' }, base[1]!]);
      await flush();
      tap(bub('id1')); tap(bub('id1'));
      await flush();
      expect(h.api.react).not.toHaveBeenCalled();
    });
  });

  it('MSG-32: puts the chips inside the message row, in the same column as the bubble, so they can sit at its edge', async () => {
    open({}, [{ ...base[0]!, reactions: [minhReacts('👍')] }, base[1]!]);
    await flush();
    const chips = root.querySelector('[data-msg="id1"] .bcol > .reacts');
    expect(chips).not.toBeNull();
    expect(chips!.previousElementSibling!.classList.contains('bub')).toBe(true);
  });

  it('UX-4: says why when the server refuses', async () => {
    open({ react: vi.fn(async () => fail('not_friends', 403)) });
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('[data-react="👍"]')!.click();
    await flush();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('MSG-13: shows a reaction that arrives live without moving the list or counting as unread', async () => {
    const h = open();
    await flush();
    const updated = { seq: 3, kind: 'updated' as const, message: { ...base[0]!, reactions: [minhReacts('😮')] } };
    h.handlers().event(C1, updated);
    await flush();
    expect(root.querySelector('[data-chip="😮"]')).not.toBeNull();
    expect(root.querySelector(`[data-chat="${C1}"] .badge`)).toBeNull();
    expect(text(root.querySelector(`[data-chat="${C1}"] .pv`)!)).toContain('tin của mẹ');
  });

  it('DLV-1: follows the words of the last message in the list when they change, and nothing else moves', async () => {
    const h = open();
    await flush();
    h.handlers().event(C1, { seq: 3, kind: 'updated', message: { ...base[1]!, body: 'đã sửa' } });
    await flush();
    expect(text(root.querySelector(`[data-chat="${C1}"] .pv`)!)).toContain('đã sửa');
  });

  it('DLV-1: does not add a changed message that this device never loaded', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 9 })], history: { [C1]: [msg(8, 'minh'), msg(9, 'mom')] }, hasMore: true });
    await flush();
    h.handlers().event(C1, { seq: 10, kind: 'updated', message: { ...msg(2, 'minh', 'cũ'), reactions: [minhReacts('👍')] } });
    await flush();
    expect(root.querySelector('[data-msg="id2"]')).toBeNull();
    expect([...root.querySelectorAll('[data-msg]')].map((m) => m.getAttribute('data-msg'))).toEqual(['id8', 'id9']);
  });

  it('DLV-1: takes the cursor forward over an updated event so nothing is asked for twice', async () => {
    const h = open();
    await flush();
    h.handlers().event(C1, { seq: 3, kind: 'updated', message: { ...base[0]!, reactions: [minhReacts('👍')] } });
    await flush();
    expect(h.live.sync).not.toHaveBeenCalled();
    h.handlers().event(C1, { seq: 5, kind: 'updated', message: { ...base[0]!, reactions: [minhReacts('❤️')] } });
    await flush();
    expect(h.live.sync).toHaveBeenCalledWith(C1, 3);
  });
});

describe('chat: editing a message', () => {
  const base = [msg(1, 'minh', 'tin của Minh'), msg(2, 'mom', 'tin của mẹ')];
  const open = (extra: Record<string, unknown> = {}, messages: ChatMessage[] = base) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: messages }, api: extra });
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;
  const menuOf = async (id: string) => { row(id).querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush(); };
  const field = () => root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
  const type = (body: string) => { field().value = body; field().dispatchEvent(new Event('input', { bubbles: true })); };
  const submit = () => root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));

  it('MSG-11: offers "Chỉnh sửa" on your own message and not on someone else\'s', async () => {
    open();
    await flush();
    await menuOf('id2');
    expect(root.querySelector('button[data-edit]')).not.toBeNull();
    await menuOf('id1');
    expect(root.querySelector('button[data-edit]')).toBeNull();
  });

  it('MSG-11: puts the words in the composer with a bar that says so', async () => {
    open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    expect(field().value).toBe('tin của mẹ');
    expect(text(root.querySelector('[data-editbar]')!)).toContain('Đang chỉnh sửa');
    expect(root.querySelector('.menu')).toBeNull();
  });

  it('MSG-11: sends the change to that message and not a new one, then leaves edit mode', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    type('  tin đã sửa  ');
    submit();
    await flush();
    expect(h.api.edit).toHaveBeenCalledWith(C1, 'id2', 'tin đã sửa');
    expect(h.api.send).not.toHaveBeenCalled();
    expect(root.querySelector('[data-editbar]')).toBeNull();
    expect(field().value).toBe('');
  });

  it('MSG-11: does not send an empty change', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    type('   ');
    submit();
    await flush();
    expect(h.api.edit).not.toHaveBeenCalled();
    expect(root.querySelector('[data-editbar]')).not.toBeNull();
  });

  it('MSG-70: does not send a change to words that show nothing', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    type('\u200B\u2800');
    submit();
    await flush();
    expect(h.api.edit).not.toHaveBeenCalled();
    expect(root.querySelector('[data-editbar]')).not.toBeNull();
  });

  it('UX-13: keeps what was typed and says why when the server refuses', async () => {
    open({ edit: vi.fn(async () => fail('message_too_long', 400)) });
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    type('quá dài');
    submit();
    await flush();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(field().value).toBe('quá dài');
    expect(root.querySelector('[data-editbar]')).not.toBeNull();
  });

  it('MSG-11: cancels with the close button and restores an empty composer', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-cancel-edit]')!.click();
    await flush();
    expect(root.querySelector('[data-editbar]')).toBeNull();
    expect(field().value).toBe('');
    expect(h.api.edit).not.toHaveBeenCalled();
  });

  it('MSG-11: leaves edit mode when the message is taken back meanwhile', async () => {
    const h = open();
    await flush();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    h.handlers().event(C1, recalled(base[1]!, 3));
    await flush();
    expect(root.querySelector('[data-editbar]')).toBeNull();
    expect(field().value).toBe('');
  });

  it('MSG-11: leaves a reply behind when you start editing', async () => {
    open();
    await flush();
    await menuOf('id1');
    root.querySelector<HTMLButtonElement>('button[data-reply]')!.click();
    await flush();
    expect(root.querySelector('[data-replybar]')).not.toBeNull();
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    expect(root.querySelector('[data-replybar]')).toBeNull();
    expect(root.querySelector('[data-editbar]')).not.toBeNull();
  });

  it('MSG-11: marks an edited message and shows the new words that arrive live', async () => {
    const h = open();
    await flush();
    expect(text(row('id1'))).not.toContain('đã chỉnh sửa');
    h.handlers().event(C1, { seq: 3, kind: 'updated', message: { ...base[0]!, body: 'đã sửa rồi', editedAt: at(11) } });
    await flush();
    expect(text(row('id1'))).toContain('đã sửa rồi');
    expect(text(row('id1'))).toContain('đã chỉnh sửa');
  });

  it('MSG-11: does not mark a message taken back as edited', async () => {
    open({}, [{ ...base[0]!, deleted: true, body: '', editedAt: at(11) }, base[1]!]);
    await flush();
    expect(text(row('id1'))).not.toContain('đã chỉnh sửa');
  });

  it('MSG-14: asks for the pins again when a pinned message is edited', async () => {
    const h = open({ pins: vi.fn(async () => ok({ pins: [base[0]!] })) });
    await flush();
    const calls = h.api.pins.mock.calls.length;
    h.handlers().event(C1, { seq: 3, kind: 'updated', message: { ...base[0]!, body: 'mới', editedAt: at(11) } });
    await flush();
    expect(h.api.pins.mock.calls.length).toBe(calls + 1);
  });
});

describe('chat: opening the menu by right-click or by a long press', () => {
  const base = [msg(1, 'minh', 'tin của Minh'), msg(2, 'mom', 'tin của mẹ')];
  const open = (extra: Record<string, unknown> = {}, messages: ChatMessage[] = base) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: messages }, api: extra });
  const bubble = (id: string) => root.querySelector(`[data-msg="${id}"] .bub`)!;
  const pointer = (type: string, init: { pointerType?: string; clientX?: number; clientY?: number } = {}) =>
    Object.assign(new Event(type, { bubbles: true }), { pointerType: init.pointerType ?? 'touch', clientX: init.clientX ?? 100, clientY: init.clientY ?? 100 });
  const menuFor = () => root.querySelector('.menu');

  it('MSG-56: opens the menu of the message that was right-clicked, and keeps the browser\'s own menu away', async () => {
    open();
    await flush();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    bubble('id1').dispatchEvent(event);
    await flush();
    expect(event.defaultPrevented).toBe(true);
    expect(menuFor()).not.toBeNull();
    expect(root.querySelector('button[data-reply]')).not.toBeNull();
  });

  it('MSG-56: right-clicking again on the same message keeps the menu open, and on another message moves it', async () => {
    open();
    await flush();
    bubble('id1').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await flush();
    bubble('id1').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await flush();
    expect(root.querySelectorAll('.menu')).toHaveLength(1);
    expect(root.querySelector('button[data-recall]')).toBeNull();
    bubble('id2').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await flush();
    expect(root.querySelectorAll('.menu')).toHaveLength(1);
    expect(root.querySelector('button[data-recall]')).not.toBeNull();
  });

  it('MSG-56: leaves the browser\'s menu alone on a message that has none (taken back, or still on its way)', async () => {
    open({ send: vi.fn(async () => fail('network', 0)) }, [{ ...base[0]!, deleted: true, body: '' }, base[1]!]);
    await flush();
    const gone = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    bubble('id1').dispatchEvent(gone);
    expect(gone.defaultPrevented).toBe(false);
    expect(menuFor()).toBeNull();
  });

  it('MSG-56: opens the menu after a finger is held on a message for 450 ms', async () => {
    const h = open();
    await flush();
    bubble('id1').dispatchEvent(pointer('pointerdown'));
    const timer = h.timers[h.timers.length - 1]!;
    expect(timer.ms).toBe(450);
    expect(menuFor()).toBeNull();
    timer.fn();
    await flush();
    expect(menuFor()).not.toBeNull();
  });

  it('MSG-56: does not open it when the finger is lifted early', async () => {
    const h = open();
    await flush();
    bubble('id1').dispatchEvent(pointer('pointerdown'));
    const timer = h.timers[h.timers.length - 1]!;
    bubble('id1').dispatchEvent(pointer('pointerup'));
    timer.fn();
    await flush();
    expect(menuFor()).toBeNull();
  });

  it('MSG-56: does not open it when the finger moves on: that is scrolling', async () => {
    const h = open();
    await flush();
    bubble('id1').dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 100 }));
    const timer = h.timers[h.timers.length - 1]!;
    bubble('id1').dispatchEvent(pointer('pointermove', { clientX: 100, clientY: 130 }));
    timer.fn();
    await flush();
    expect(menuFor()).toBeNull();
  });

  it('MSG-56: still opens it when the finger only drifts a little', async () => {
    const h = open();
    await flush();
    bubble('id1').dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 100 }));
    const timer = h.timers[h.timers.length - 1]!;
    bubble('id1').dispatchEvent(pointer('pointermove', { clientX: 103, clientY: 104 }));
    timer.fn();
    await flush();
    expect(menuFor()).not.toBeNull();
  });

  it('MSG-56: does not open it when the finger is cancelled or leaves the message', async () => {
    const h = open();
    await flush();
    for (const end of ['pointercancel', 'pointerleave']) {
      bubble('id1').dispatchEvent(pointer('pointerdown'));
      const timer = h.timers[h.timers.length - 1]!;
      bubble('id1').dispatchEvent(pointer(end));
      timer.fn();
      await flush();
      expect(menuFor()).toBeNull();
    }
  });

  it('MSG-56: forgets an earlier press when a new finger goes down on another message', async () => {
    const h = open();
    await flush();
    bubble('id1').dispatchEvent(pointer('pointerdown'));
    const first = h.timers[h.timers.length - 1]!;
    bubble('id2').dispatchEvent(pointer('pointerdown'));
    first.fn();
    await flush();
    expect(menuFor()).toBeNull();
  });

  it('MSG-56: does not start a long press for a mouse', async () => {
    const h = open();
    await flush();
    const before = h.timers.length;
    bubble('id1').dispatchEvent(pointer('pointerdown', { pointerType: 'mouse' }));
    expect(h.timers.length).toBe(before);
  });

  it('MSG-56: does not start a long press on a message with no menu', async () => {
    const h = open({}, [{ ...base[0]!, deleted: true, body: '' }, base[1]!]);
    await flush();
    const before = h.timers.length;
    bubble('id1').dispatchEvent(pointer('pointerdown'));
    expect(h.timers.length).toBe(before);
  });

  it('MSG-56: keeps the button for keyboard and screen reader use', async () => {
    open();
    await flush();
    const button = root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!;
    expect(button.getAttribute('aria-label')).toBe('Tùy chọn tin nhắn');
    expect(button.hidden).toBe(false);   // the stylesheet may hide it from the eye, never from the page
    button.click();
    await flush();
    expect(menuFor()).not.toBeNull();
  });
});

describe('chat: where the menu opens', () => {
  const base = [msg(1, 'minh', 'tin của Minh')];
  it('SEC-8: is placed at the pointer, through the style object (a style attribute is refused by the page policy)', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: base } });
    await flush();
    root.querySelector('[data-msg="id1"] .bub')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300.4, clientY: 150 }));
    await flush();
    const menu = root.querySelector<HTMLElement>('.menu')!;
    expect(menu.style.getPropertyValue('--x')).toBe('300px');
    expect(menu.style.getPropertyValue('--y')).toBe('150px');
  });

  it('MSG-56: opens leftwards from the "..." of your own message, and at the pointer for someone else\'s', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: [msg(1, 'minh', 'tin của Minh'), msg(2, 'mom', 'tin của tôi')] } });
    await flush();
    const xAfterDots = async (id: string) => {
      const button = root.querySelector<HTMLButtonElement>(`[data-msg="${id}"] button[data-menu]`)!;
      button.getBoundingClientRect = () => ({ left: 488, right: 520, top: 100, bottom: 132 } as DOMRect);
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 500, clientY: 120 }));
      await flush();
      return root.querySelector<HTMLElement>('.menu')!.style.getPropertyValue('--x');
    };
    expect(await xAfterDots('id2')).toBe('284px');
    expect(await xAfterDots('id1')).toBe('500px');
  });

  it('MSG-56: closes when the dimmed area behind it is pressed, and on Escape', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: base } });
    await flush();
    const open = async () => { root.querySelector('[data-msg="id1"] .bub')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await flush(); };
    await open();
    root.querySelector<HTMLElement>('[data-scrim]')!.click(); await flush();
    expect(root.querySelector('.menu')).toBeNull();
    await open();
    root.querySelector('.menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    expect(root.querySelector('.menu')).toBeNull();
  });
});

describe('chat: runs of messages', () => {
  it('MSG-55: shows the time on the last message of a run only, and keeps it for a screen reader on the others', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: [msg(1, 'minh', 'một'), msg(2, 'minh', 'hai')] } });
    await flush();
    expect(root.querySelector('[data-msg="id1"] .ts')).toBeNull();
    expect(root.querySelector('[data-msg="id1"] .sr-only')!.textContent).toMatch(/\d{2}:\d{2}/);
    expect(root.querySelector('[data-msg="id2"] .ts')!.textContent).toMatch(/\d{2}:\d{2}/);
  });
});

describe('chat: the list of conversations', () => {
  const several = [chat(C1, 'Đào Thị Lan', { lastSeq: 0 }), chat(C2, 'Gia đình', { lastSeq: 0 })];
  const type = (value: string) => { const f = root.querySelector<HTMLInputElement>('input[name="filter"]')!; f.value = value; f.dispatchEvent(new Event('input', { bubbles: true })); };
  const names = () => [...root.querySelectorAll('.item .nm')].map((n) => n.textContent);

  it('MSG-28: filters by name as you type, ignoring accents and capitals, and brings everything back when cleared', async () => {
    start({ chats: several });
    await flush();
    expect(names()).toEqual(['Đào Thị Lan', 'Gia đình']);
    type('DAO'); await flush();
    expect(names()).toEqual(['Đào Thị Lan']);
    type('gia dinh'); await flush();
    expect(names()).toEqual(['Gia đình']);
    type(''); await flush();
    expect(names()).toHaveLength(2);
  });

  it('MSG-28: says so when nothing matches, and Escape clears the search', async () => {
    start({ chats: several });
    await flush();
    type('zzz'); await flush();
    expect(root.querySelector('[data-no-match]')).not.toBeNull();
    root.querySelector('input[name="filter"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    expect(root.querySelector('[data-no-match]')).toBeNull();
    expect(names()).toHaveLength(2);
  });

  describe('finding friends and groups by name', () => {
    const C3 = '33333333-3333-4333-8333-333333333333';
    const mixed = [chat(C1, 'Đào Thị Lan', { lastSeq: 0 }), { ...chat(C2, 'Gia đình', { lastSeq: 0 }), kind: 'group' as const, peer: null }];
    const friendList = (friends: Array<{ gomId: string; displayName: string }>) => vi.fn(async () => ok({ friends, incoming: [], outgoing: [] }));
    const heading = (attr: string) => root.querySelector(`[data-${attr}]`);
    const under = (attr: string) => [...(heading(attr)?.nextElementSibling?.querySelectorAll('.nm') ?? [])].map((n) => n.textContent);

    it('MSG-28: lists friends first, then groups, each under its heading, and never searches messages', async () => {
      const h = start({ chats: mixed, api: { friends: friendList([{ gomId: 'đào thị lan', displayName: 'Đào Thị Lan' }, { gomId: 'minh', displayName: 'Minh' }]) } });
      await flush();
      expect(heading('found-friends')).toBeNull();   // nothing typed: the plain list
      type('i'); await flush();
      expect(text(heading('found-friends')!)).toBe('Bạn bè');
      expect(under('found-friends')).toEqual(['Đào Thị Lan', 'Minh']);   // the conversation first, then a friend not written to
      expect(text(heading('found-groups')!)).toBe('Nhóm');
      expect(under('found-groups')).toEqual(['Gia đình']);
      expect(h.api.friends).toHaveBeenCalledTimes(2);   // once when the page opened (the contacts icon's number), once for this search
      type('in'); await flush();
      expect(h.api.friends).toHaveBeenCalledTimes(2);   // and no more for one search
      for (const t of h.timers) if (t.live) t.fn();
      await flush();
      expect(h.api.search).not.toHaveBeenCalled();
    });

    it('MSG-28: finds a friend by Gom ID too, and leaves out a heading with nothing under it', async () => {
      start({ chats: mixed, api: { friends: friendList([{ gomId: 'beo', displayName: 'Hoa' }]) } });
      await flush();
      type('beo'); await flush();
      expect(under('found-friends')).toEqual(['Hoa']);
      expect(text(root.querySelector('[data-start-chat="beo"]')!)).toContain('@beo');
      expect(heading('found-groups')).toBeNull();
    });

    it('MSG-28: opens a conversation with a friend not written to yet, and the search is done', async () => {
      const h = start({ chats: mixed, api: { friends: friendList([{ gomId: 'minh', displayName: 'Minh' }]), openDirect: vi.fn(async () => ok({ id: C3 })) } });
      await flush();
      type('minh'); await flush();
      root.querySelector<HTMLButtonElement>('[data-start-chat="minh"]')!.click();
      await flush(); await flush();
      expect(h.api.openDirect).toHaveBeenCalledWith('minh');
      expect(h.nav.path).toBe(`/c/${C3}`);
      expect(root.querySelector<HTMLInputElement>('input[name="filter"]')!.value).toBe('');
      expect(heading('found-friends')).toBeNull();
    });

    it('MSG-28: still finds a hidden conversation, under its own heading', async () => {
      start({ chats: [...mixed, chat(C3, 'Cường', { hidden: true })], api: { friends: friendList([]) } });
      await flush();
      expect(names()).not.toContain('Cường');
      type('cuong'); await flush();
      expect(text(root.querySelector('[data-hidden-label]')!)).toBe('Đã ẩn');
      expect([...root.querySelectorAll('[data-hidden-list] .nm')].map((n) => n.textContent)).toEqual(['Cường']);
      expect(heading('found-friends')).toBeNull();   // a hidden one is not listed twice
    });
  });

  it('MSG-28: has no search when there is nothing to search', async () => {
    start({ chats: [] });
    await flush();
    expect(root.querySelector('input[name="filter"]')).toBeNull();
  });

  it('MSG-54: goes home from the Gom button: the open conversation closes and the address is the start', async () => {
    const h = start({ path: `/c/${C1}`, chats: several });
    await flush();
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).toBe('thread');
    root.querySelector<HTMLAnchorElement>('a.brand')!.click();
    await flush();
    expect(root.querySelector('.chat')!.getAttribute('data-pane')).toBe('list');
    expect(h.nav.push).toHaveBeenLastCalledWith('/');
  });

  it('MSG-54: does not add a history entry when the Gom button is pressed at the start already', async () => {
    const h = start({ chats: several });
    await flush();
    root.querySelector<HTMLAnchorElement>('a.brand')!.click();
    await flush();
    expect(h.nav.push).not.toHaveBeenCalled();
  });

  // no requirement: layout and look, from design/design-notes.md
  it('shows a welcome in the empty right side instead of nothing', async () => {
    start({ chats: several });
    await flush();
    expect(text(root.querySelector('.thread-pane.none')!)).toContain('Chọn một cuộc trò chuyện');
    expect(root.querySelector('.thread-pane.none svg')).not.toBeNull();
  });
});

describe('chat: avatars and the header', () => {
  // no requirement: layout and look, from design/design-notes.md
  it('has no theme button in the list header any more (it lives in settings)', async () => {
    start({ chats: [chat(C1, 'Minh', { lastSeq: 0 })] });
    await flush();
    expect(root.querySelectorAll('.list-pane header button')).toHaveLength(0);
    expect(root.querySelector('.list-pane .tabbar a[href="/settings"]')).not.toBeNull();
  });

  // no requirement: layout and look, from design/design-notes.md
  it('colours the avatar beside a message in a group by the sender\'s name', async () => {
    const G = '55555555-5555-4555-8555-555555555555';
    const hung = { ...msg(1, 'minh', 'xin chào', at(10, 1), G), sender: { id: 'u-hung', displayName: 'Hùng' } };
    expect(avatarTone('Hùng')).not.toBe(1);
    start({ path: `/c/${G}`, chats: [{ id: G, kind: 'group', title: 'Nhóm', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 3 }], history: { [G]: [hung] } });
    await flush();
    expect(root.querySelector('[data-msg="id1"] .av.sm')!.classList.contains(`a${avatarTone('Hùng')}`)).toBe(true);
  });

  // no requirement: layout and look, from design/design-notes.md
  it('gives a person the same colour in the list and in the thread', async () => {
    const name = 'Hùng';   // not tone 1, so a page that never varies its avatars fails here
    expect(avatarTone(name)).not.toBe(1);
    start({ path: `/c/${C1}`, chats: [chat(C1, name, { lastSeq: 0 })] });
    await flush();
    expect(root.querySelector('.item .av')!.classList.contains(`a${avatarTone(name)}`)).toBe(true);
    expect(root.querySelector('.th-head .av')!.classList.contains(`a${avatarTone(name)}`)).toBe(true);
  });
});

/** The colour sheet opens on "Chỉ mình tôi"; these tests are about the shared look. */
const chooseEveryone = (): void => {
  const all = root.querySelector<HTMLInputElement>('[data-look-panel] input[name="look-scope"][value="all"]')!;
  all.checked = true; all.dispatchEvent(new Event('change'));
};

describe('chat: the desktop shell (info panel)', () => {
  const G = '33333333-3333-4333-8333-333333333333';
  const group = (): Conversation => ({ id: G, kind: 'group', title: 'Nhóm nhà', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 2 });
  const people = [
    { id: 'u-mom', displayName: 'Mẹ', isMe: true, isFriend: false, gomId: 'mom', request: 'none' as const, role: 'leader' as const },
    { id: 'u-a', displayName: 'Anh', isMe: false, isFriend: true, gomId: 'anh', request: 'none' as const, role: 'member' as const },
  ];
  beforeEach(() => { try { localStorage.removeItem('gom-info'); } catch { /* nothing to clear */ } });

  it('MSG-58: opens an info panel with the pins and the members of a group, and remembers that it is open', async () => {
    const pinned = msg(1, 'mom', 'ghim này', at(10), G);
    const h = start({
      path: `/c/${G}`, chats: [group()], history: { [G]: [pinned] },
      api: { groupMembers: vi.fn(async () => ok(people)), pins: vi.fn(async () => ok({ pins: [pinned] })) },
    });
    await flush();
    expect(root.querySelector('[data-info-panel]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-info]')!.click();
    await flush();
    const panel = root.querySelector('[data-info-panel]')!;
    expect(text(panel)).toContain('Nhóm nhà');
    expect(panel.querySelector('[data-info-pin]')).not.toBeNull();
    expect(text(panel.querySelector('[data-group-row="members"]')!)).toContain('2');
    panel.querySelector<HTMLButtonElement>('[data-group-row="members"]')!.click();
    await flush();
    expect(root.querySelectorAll('[data-info-member]')).toHaveLength(2);
    expect(h.api.groupMembers).toHaveBeenCalledWith(G);
    expect(localStorage.getItem('gom-info')).toBe('1');
    root.querySelector<HTMLButtonElement>('[data-info]')!.click();
    await flush();
    expect(root.querySelector('[data-info-panel]')).toBeNull();
    expect(localStorage.getItem('gom-info')).toBe('0');
  });

  it('SET-7: sets a conversation\'s own colour and background from its info panel, for everyone, and draws its pane in them', async () => {
    const setLook = vi.fn(async () => ok(undefined));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { palette: 'man' })], history: { [C1]: [msg(1, 'minh')] }, api: { setLook } });
    await flush();
    expect(root.querySelector('[data-chat="' + C2 + '"] .look-dot')!.getAttribute('data-palette')).toBe('man');
    expect(root.querySelector('[data-chat="' + C1 + '"] .look-dot')).toBeNull();
    expect(root.querySelector('.thread-pane')!.hasAttribute('data-palette')).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-info]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-look]')!.click();
    await flush();
    chooseEveryone();
    await flush();
    const panel = () => root.querySelector<HTMLElement>('[data-look-panel]')!;
    expect(panel().querySelectorAll('[data-look-colours] input')).toHaveLength(7);   // each person's own, then the six pairs
    expect(panel().querySelector<HTMLInputElement>('[data-look-colours] input[value=""]')!.checked).toBe(true);
    const troi = panel().querySelector<HTMLInputElement>('[data-look-colours] input[value="troi"]')!;
    troi.checked = true; troi.dispatchEvent(new Event('change'));
    await flush();
    expect(panel().querySelector('[data-look-preview]')!.getAttribute('data-palette')).toBe('troi');
    panel().querySelector<HTMLButtonElement>('[data-look-tab="pattern"]')!.click();
    await flush();
    expect(panel().querySelectorAll('[data-look-patterns] input')).toHaveLength(14);   // each person's own, then thirteen
    const nonla = panel().querySelector<HTMLInputElement>('[data-look-patterns] input[value="nonla"]')!;
    nonla.checked = true; nonla.dispatchEvent(new Event('change'));
    panel().querySelector<HTMLButtonElement>('[data-look-save]')!.click();
    await flush();
    expect(setLook).toHaveBeenCalledWith(C1, 'troi', 'nonla');
    expect(root.querySelector('[data-look-panel]')).toBeNull();
    expect(root.querySelector('.thread-pane')!.getAttribute('data-palette')).toBe('troi');
    expect(root.querySelector<HTMLElement>('.thread-pane .backdrop')!.dataset['pattern']).toBe('nonla');
  });

  it('UX-15: closes the colour dialog on a click on the dimmed area outside it, without saving', async () => {
    const setLook = vi.fn(async () => ok(undefined));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { setLook } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-look]')!.click();
    await flush();
    const panel = root.querySelector<HTMLDialogElement>('[data-look-panel]')!;
    panel.getBoundingClientRect = () => ({ left: 100, right: 300, top: 100, bottom: 300, width: 200, height: 200, x: 100, y: 100, toJSON: () => ({}) });
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 200 }));
    await flush();
    expect(root.querySelector('[data-look-panel]')).not.toBeNull();
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }));
    await flush();
    expect(root.querySelector('[data-look-panel]')).toBeNull();
    expect(setLook).not.toHaveBeenCalled();
  });

  it('UX-13: keeps the dialog open with the reason when the server says no', async () => {
    const setLook = vi.fn(async () => fail('not_friends', 403));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { palette: 'la', pattern: 'drum' })], history: { [C1]: [msg(1, 'minh')] }, api: { setLook } });
    await flush();
    expect(root.querySelector('.thread-pane')!.getAttribute('data-palette')).toBe('la');
    root.querySelector<HTMLButtonElement>('[data-info]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-look]')!.click();
    await flush();
    chooseEveryone();
    await flush();
    const each = root.querySelector<HTMLInputElement>('[data-look-panel] [data-look-colours] input[value=""]')!;
    expect(root.querySelector<HTMLInputElement>('[data-look-panel] input[value="la"]')!.checked).toBe(true);
    each.checked = true; each.dispatchEvent(new Event('change'));
    root.querySelector<HTMLButtonElement>('[data-look-save]')!.click();
    await flush();
    expect(setLook).toHaveBeenCalledWith(C1, null, 'drum');
    expect(root.querySelector('[data-look-panel]')).not.toBeNull();
    expect(root.querySelector('.thread-pane')!.getAttribute('data-palette')).toBe('la');
  });

  it('MSG-58: starts with the panel open when it was left open, and asks for the members only for a group', async () => {
    localStorage.setItem('gom-info', '1');
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { groupMembers: vi.fn(async () => ok(people)) } });
    await flush();
    expect(root.querySelector('[data-info-panel]')).not.toBeNull();
    expect(h.api.groupMembers).not.toHaveBeenCalled();
    expect(root.querySelector('[data-info-member]')).toBeNull();
  });
});

describe('chat: videos', () => {
  const clip = (name = 'clip.mov', bytes = 3) => new File([new Uint8Array(bytes)], name, { type: 'video/quicktime' });
  const video = (id: string, extra: Partial<Attachment> = {}): Attachment => ({ id, kind: 'video', name: 'clip.mp4', size: 4096, width: 1280, height: 720, durationMs: 42_000, ...extra });
  const open = (opts: { api?: Record<string, unknown>; history?: ChatMessage[]; prepareVideo?: ChatDeps['prepareVideo'] } = {}) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: opts.history?.length ?? 0 })], history: { [C1]: opts.history ?? [] }, api: opts.api ?? {}, ...(opts.prepareVideo ? { prepareVideo: opts.prepareVideo } : {}) });
  const pickGallery = async (files: File[]) => {
    const input = root.querySelector<HTMLInputElement>('input[name="gallery"]')!;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(); await flush();
  };

  it('MED-22: has one "+" before the field, whose menu offers pictures and videos and any file', async () => {
    open();
    await flush();
    expect(root.querySelector('[data-gallery]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-plus]')!.click();
    await flush();
    const gallery = root.querySelector<HTMLInputElement>('input[name="gallery"]')!;
    expect(gallery.accept).toBe('image/*,video/*');
    expect(gallery.multiple).toBe(true);
    expect(text(root.querySelector('[data-gallery]')!)).toBe('Gửi ảnh hoặc video');
    expect(text(root.querySelector('[data-attach]')!)).toBe('Đính kèm tệp');
    expect(root.querySelector<HTMLInputElement>('input[name="files"]')!.accept).toBe('');
  });

  it('MED-22: closes the "+" menu with Escape, with a tap outside, and once a choice is made', async () => {
    open();
    await flush();
    const plus = () => root.querySelector<HTMLButtonElement>('[data-plus]')!;
    plus().click(); await flush();
    root.querySelector('.attach-menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    expect(root.querySelector('.attach-menu')).toBeNull();
    plus().click(); await flush();
    root.querySelector<HTMLElement>('[data-attach-scrim]')!.click(); await flush();
    expect(root.querySelector('.attach-menu')).toBeNull();
    plus().click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-gallery]')!.click(); await flush();
    expect(root.querySelector('.attach-menu')).toBeNull();
  });

  it('MED-9: makes a video smaller on the device, showing how far it is, then sends it as an MP4 with its still picture', async () => {
    let progress: (f: number) => void = () => undefined;
    let done: (v: { video: Blob; poster: Blob | null }) => void = () => undefined;
    const prepareVideo = vi.fn((_f: File, onProgress: (f: number) => void, _max: number) => { progress = onProgress; return new Promise<{ video: Blob; poster: Blob | null }>((r) => { done = r; }); });
    const upload = vi.fn(async (_c: string, file: File) => ok(video('v1', { name: file.name })));
    const setPoster = vi.fn(async () => ok(undefined));
    const h = open({ api: { upload, setPoster }, prepareVideo });
    await flush();
    await pickGallery([clip('Nhà mình.mov')]);
    expect(prepareVideo).toHaveBeenCalledOnce();
    expect(prepareVideo.mock.calls[0]![2]).toBe(45 * 1024 * 1024);
    const bar = root.querySelector<HTMLProgressElement>('[data-tray-converting]')!;
    expect(bar.getAttribute('aria-label')).toBe('Đang chuẩn bị video Nhà mình.mov');
    progress(0.5); await flush();
    expect(root.querySelector<HTMLProgressElement>('[data-tray-converting]')!.value).toBe(0.5);
    // The bar moves in twentieths: a page with a long thread is not drawn again for every report.
    progress(0.52); await flush();
    expect(root.querySelector<HTMLProgressElement>('[data-tray-converting]')!.value).toBe(0.5);
    progress(0.56); await flush();
    expect(root.querySelector<HTMLProgressElement>('[data-tray-converting]')!.value).toBe(0.56);
    expect(root.querySelector<HTMLButtonElement>('.composer .send')!.disabled).toBe(true);
    expect(upload).not.toHaveBeenCalled();

    const poster = new Blob([new Uint8Array([9])], { type: 'image/jpeg' });
    done({ video: new Blob([new Uint8Array(5)], { type: 'video/mp4' }), poster });
    await flush(); await flush(); await flush();
    const sent = upload.mock.calls[0]![1];
    expect(sent.name).toBe('Nhà mình.mp4');
    expect(sent.type).toBe('video/mp4');
    expect(sent.size).toBe(5);
    expect(setPoster).toHaveBeenCalledWith('v1', poster);
    expect(root.querySelector('[data-tray-item] img')!.getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
    expect(root.querySelector<HTMLButtonElement>('.composer .send')!.disabled).toBe(false);
    expect(h.api.upload).toHaveBeenCalledOnce();
  });

  it('MED-9: says a video over the limit that this device cannot shrink cannot be shrunk, not that it is too long', async () => {
    const upload = vi.fn(async (_c: string, _f: File) => ok(video('v1')));
    open({ api: { upload }, prepareVideo: vi.fn(async () => null) });
    await flush();
    const big = clip('b.mp4');
    Object.defineProperty(big, 'size', { value: 45 * 1024 * 1024 + 1 });
    await pickGallery([big]);
    expect(upload).not.toHaveBeenCalled();
    expect(text(root.querySelector('[data-tray-item].failed [role="alert"]')!)).toContain('Máy này không thu nhỏ được video này.');
  });

  it('MED-9: sends the video as it is when the device cannot make it smaller, and refuses one over the limit before any upload', async () => {
    const upload = vi.fn(async (_c: string, _f: File) => ok(video('v1')));
    open({ api: { upload }, prepareVideo: vi.fn(async () => 'too_long' as const) });
    await flush();
    const small = clip('a.mp4', 10);
    await pickGallery([small]);
    expect(upload.mock.calls[0]![1]).toBe(small);

    const big = clip('b.mp4');
    Object.defineProperty(big, 'size', { value: 45 * 1024 * 1024 + 1 });
    await pickGallery([big]);
    expect(upload).toHaveBeenCalledOnce();
    expect(text(root.querySelector('[data-tray-item].failed [role="alert"]')!)).toContain('Video quá lớn (tối đa 45 MB, khoảng 8 phút).');
  });

  it('MED-9: plays a video in its message with its still picture and length, and offers a download where it cannot play', async () => {
    open({ history: [{ ...msg(1, 'minh', ''), attachments: [video('v1')] }] });
    await flush();
    const player = root.querySelector<HTMLVideoElement>('[data-video="v1"] video')!;
    expect(player.getAttribute('src')).toBe('/api/attachments/v1');
    expect(player.getAttribute('poster')).toBe('/api/attachments/v1/thumb');
    expect(player.controls).toBe(true);
    expect(player.getAttribute('preload')).toBe('metadata');
    expect(player.getAttribute('aria-label')).toBe('Video clip.mp4, dài 0:42');
    expect(text(root.querySelector('[data-video="v1"] .vid-len')!)).toBe('0:42');
    player.dispatchEvent(new Event('error'));
    await flush();
    expect(root.querySelector('[data-video="v1"]')).toBeNull();
    expect(root.querySelector('a[data-video-download="v1"]')!.getAttribute('download')).toBe('clip.mp4');
  });

  it('MED-9: a video that loads with no picture to show says it cannot play and offers the download', async () => {
    open({ history: [{ ...msg(1, 'minh', ''), attachments: [video('v1')] }] });
    await flush();
    root.querySelector<HTMLVideoElement>('[data-video="v1"] video')!.dispatchEvent(new Event('loadedmetadata'));
    await flush();
    expect(root.querySelector('video')).toBeNull();
    const card = root.querySelector('a[data-video-download="v1"]')!;
    expect(text(card)).toContain('Không phát được trên thiết bị này');
    expect(card.getAttribute('download')).toBe('clip.mp4');
  });

  it('MED-9: one that does show a picture stays a player', async () => {
    open({ history: [{ ...msg(1, 'minh', ''), attachments: [video('v1')] }] });
    await flush();
    const player = root.querySelector<HTMLVideoElement>('[data-video="v1"] video')!;
    Object.defineProperty(player, 'videoWidth', { value: 1280 });
    player.dispatchEvent(new Event('loadedmetadata'));
    await flush();
    expect(root.querySelector('[data-video="v1"] video')).not.toBeNull();
    expect(root.querySelector('a[data-video-download="v1"]')).toBeNull();
  });

  it('MED-9: shows a video in the grid of pictures with a play mark, and plays it in the viewer', async () => {
    const v = video('v1');
    const shown = { ...msg(1, 'minh', ''), attachments: [v] };
    const listed = { attachment: v, messageId: shown.id, seq: 1, createdAt: shown.createdAt, sender: shown.sender, body: '' };
    open({ history: [shown], api: { media: vi.fn(async (_c: string, kind: string) => ok({ items: kind === 'image' ? [listed] : [], hasMore: false })) } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-page-open]')!.click();
    await flush(); await flush();
    await openRow('media');
    const tile = root.querySelector<HTMLButtonElement>('[data-info-pic="v1"]')!;
    expect(tile.classList.contains('vtile')).toBe(true);
    expect(tile.getAttribute('aria-label')).toBe('Video clip.mp4, dài 0:42');
    tile.click();
    await flush();
    const player = root.querySelector<HTMLVideoElement>('[data-viewer] [data-viewer-slide="v1"] video')!;
    expect(player.getAttribute('src')).toBe('/api/attachments/v1');
    expect(player.controls).toBe(true);
  });

  it('MSG-53: says a video was sent in the list', async () => {
    start({ chats: [chat(C1, 'Minh', { lastSeq: 1, lastMessage: { seq: 1, body: '', createdAt: at(10, 1), sender: { id: 'u-minh', displayName: 'Minh' }, attachment: 'video' } })] });
    await flush();
    expect(text(root.querySelector('[data-chat] .pv')!)).toBe('Đã gửi một video');
  });

  it('OWN-4: says a trimmed video is gone, keeping its place', async () => {
    open({ history: [{ ...msg(1, 'minh', ''), attachments: [video('v2', { removed: true })] }] });
    await flush();
    expect(text(root.querySelector('[data-video-removed="v2"]')!)).toBe('Video không còn khả dụng');
  });
});

describe('chat: pictures and files', () => {
  const photo = (name = 'a.jpg') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });
  const att = (id: string, kind: 'image' | 'file' = 'image', name = 'a.webp'): Attachment => ({ id, kind, name, size: 2048, width: 40, height: 30 });
  const open = (extra: Record<string, unknown> = {}, history: ChatMessage[] = []) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: history.length })], history: { [C1]: history }, api: extra });
  const choose = async (files: File[]) => {
    const input = root.querySelector<HTMLInputElement>('input[name="files"]')!;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  };
  const trayItems = () => [...root.querySelectorAll<HTMLElement>('[data-tray-item]')];

  it('MED-15: gives a picture, a moving picture and a video their own size before they load, so the conversation does not move', async () => {
    open({}, [
      { ...msg(1, 'minh', ''), attachments: [att('p1')] },
      { ...msg(2, 'minh', ''), attachments: [{ ...att('g1', 'image', 'meo.gif'), animated: true }] },
      { ...msg(3, 'minh', ''), attachments: [{ id: 'v1', kind: 'video', name: 'clip.mp4', size: 4096, width: 1280, height: 720 }] },
      { ...msg(4, 'minh', ''), attachments: [{ ...att('p2'), width: null, height: null }] },
      { ...msg(5, 'minh', ''), attachments: [att('p3'), att('p4')] },
    ]);
    await flush();
    const size = (selector: string) => { const s = root.querySelector<HTMLElement>(selector)!.style; return [s.getPropertyValue('--w'), s.getPropertyValue('--r')]; };
    expect(size('[data-pic="p1"] img')).toEqual(['40px', String(40 / 30)]);
    expect(size('[data-moving="g1"] img')).toEqual(['40px', String(40 / 30)]);
    expect(size('[data-video="v1"] video')).toEqual(['1280px', String(1280 / 720)]);
    expect(size('[data-pic="p2"] img')).toEqual(['', '']);
    // A picture in a grid carries them too; there the CSS gives each a square of the grid's width instead.
    expect(size('[data-pic="p3"] img')).toEqual(['40px', String(40 / 30)]);
  });

  it('MED-43: shows four of six pictures, the fourth saying two more, and the viewer reaches all six', async () => {
    open({}, [{ ...msg(1, 'minh', ''), attachments: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id) => att(id)) }]);
    await flush();
    const shown = [...root.querySelectorAll<HTMLElement>('[data-pics] [data-pic]')];
    expect(shown.map((p) => p.dataset.pic)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(text(shown[3]!)).toBe('+2');
    expect(text(shown[0]!)).toBe('');
    shown[3]!.click();
    await flush();
    expect(text(root.querySelector('[data-viewer]')!)).toContain('4 / 6');
  });

  it('MED-43: shows all of four pictures, with nothing written on them', async () => {
    open({}, [{ ...msg(1, 'minh', ''), attachments: ['p1', 'p2', 'p3', 'p4'].map((id) => att(id)) }]);
    await flush();
    const shown = [...root.querySelectorAll<HTMLElement>('[data-pics] [data-pic]')];
    expect(shown).toHaveLength(4);
    expect(text(shown[3]!)).toBe('');
  });

  it('MED-22: uploads what was chosen, shows it in the tray, and sends the message with the uploads, in the order chosen', async () => {
    const upload = vi.fn(async (_c: string, file: { name?: string }) => ok(att(`id-${file.name}`, 'image', file.name)));
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(10), c), clientId }));
    const h = open({ upload, send });
    await flush();
    await choose([photo('1.jpg'), photo('2.jpg')]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(trayItems()).toHaveLength(2);
    expect(trayItems()[0]!.querySelector('img')!.getAttribute('src')).toBe('/api/attachments/id-1.jpg/thumb');

    compose('xem này');
    submitForm();
    await flush();
    expect(send).toHaveBeenCalledWith(C1, 'new-1', 'xem này', undefined, ['id-1.jpg', 'id-2.jpg']);
    expect(trayItems()).toHaveLength(0);
    expect(h.api.upload).toHaveBeenCalledTimes(2);
  });

  it('MED-22: sends only pictures with no words', async () => {
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(10), c), clientId }));
    open({ upload: vi.fn(async () => ok(att('p1'))), send });
    await flush();
    await choose([photo()]);
    submitForm();
    await flush();
    expect(send).toHaveBeenCalledWith(C1, 'new-1', '', undefined, ['p1']);
  });

  it('MED-22: does not send while a file is still going up, and the send button says so', async () => {
    const finish: Array<(v: unknown) => void> = [];
    const send = vi.fn();
    open({ upload: vi.fn(() => new Promise((resolve) => { finish.push(resolve); })), send });
    await flush();
    await choose([photo()]);
    expect(root.querySelector<HTMLButtonElement>('.composer .send')!.disabled).toBe(true);
    expect(root.querySelector('[data-tray-item] progress')).not.toBeNull();
    compose('xin chào');
    submitForm();
    await flush();
    expect(send).not.toHaveBeenCalled();
    finish[0]!(ok(att('p1')));
    await flush();
    expect(root.querySelector<HTMLButtonElement>('.composer .send')!.disabled).toBe(false);
  });

  it('MED-22: shows why an upload failed in words and lets the person try again or remove it', async () => {
    const upload = vi.fn()
      .mockResolvedValueOnce(fail('too_large', 413))
      .mockResolvedValueOnce(ok(att('p1')));
    open({ upload });
    await flush();
    await choose([photo()]);
    expect(text(root.querySelector('[data-tray-item] [role="alert"]')!)).toContain('Tệp quá lớn');
    expect(root.querySelector<HTMLButtonElement>('.composer .send')!.disabled).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-tray-retry]')!.click();
    await flush();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-tray-item] img')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-tray-remove]')!.click();
    await flush();
    expect(trayItems()).toHaveLength(0);
  });

  it('MED-1: takes at most ten and says so', async () => {
    const upload = vi.fn(async (_c: string, f: { name?: string }) => ok(att(`id-${f.name}`)));
    open({ upload });
    await flush();
    await choose(Array.from({ length: 12 }, (_, i) => photo(`${i}.jpg`)));
    expect(trayItems()).toHaveLength(10);
    expect(upload).toHaveBeenCalledTimes(10);
    expect(root.textContent).toContain('tối đa 10 tệp');
  });

  it('MED-22: goes up two at a time', async () => {
    const finish: Array<(v: unknown) => void> = [];
    const upload = vi.fn(() => new Promise((resolve) => { finish.push(resolve); }));
    open({ upload });
    await flush();
    await choose([photo('1'), photo('2'), photo('3')]);
    expect(upload).toHaveBeenCalledTimes(2);
    finish[0]!(ok(att('a')));
    await flush();
    expect(upload).toHaveBeenCalledTimes(3);
  });

  it('MED-22: takes pictures pasted into the box, and leaves pasted text alone', async () => {
    const upload = vi.fn(async () => ok(att('p1')));
    open({ upload });
    await flush();
    const area = root.querySelector('textarea')!;
    const textPaste = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
    Object.defineProperty(textPaste, 'clipboardData', { value: { files: [] } });
    area.dispatchEvent(textPaste);
    expect(textPaste.defaultPrevented).toBe(false);
    const filePaste = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
    Object.defineProperty(filePaste, 'clipboardData', { value: { files: [photo()] } });
    area.dispatchEvent(filePaste);
    await flush();
    expect(filePaste.defaultPrevented).toBe(true);
    expect(upload).toHaveBeenCalledOnce();
  });

  it('MED-22: takes a GIF from the app\'s keyboard into the open conversation, only while its message box has the focus', async () => {
    const upload = vi.fn(async () => ok(att('g1')));
    let hand: (file: File) => void = () => { throw new Error('not handed over'); };
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [] }, api: { upload }, keyboardImages: (callback) => { hand = callback; } });
    await flush();
    const gif = new File([new Uint8Array([71, 73, 70])], 'keyboard.gif', { type: 'image/gif' });
    hand(gif);   // the box does not have the focus: it went elsewhere (search, a dialog)
    await flush();
    expect(upload).not.toHaveBeenCalled();
    root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!.focus();
    hand(gif);
    await flush();
    expect(upload).toHaveBeenCalledOnce();
  });

  it('MED-22: draws the pictures of a message as thumbnails and its files as cards, with no empty bubble of words', async () => {
    const m: ChatMessage = { ...msg(1, 'minh', '', at(10)), attachments: [att('p1'), att('p2'), att('f1', 'file', 'ghi chú.txt')] };
    open({}, [m]);
    await flush();
    const bubble = root.querySelector('[data-msg="id1"] .bub')!;
    expect(bubble.querySelectorAll('.pic img')).toHaveLength(2);
    expect(bubble.querySelector('.pic img')!.getAttribute('src')).toBe('/api/attachments/p1/thumb');
    expect(bubble.querySelector('.pic img')!.getAttribute('width')).toBe('40');
    const card = bubble.querySelector<HTMLAnchorElement>('.filecard')!;
    expect(card.getAttribute('href')).toBe('/api/attachments/f1');
    expect(card.getAttribute('download')).toBe('ghi chú.txt');
    expect(text(card)).toContain('2 KB');
    expect(bubble.querySelector('.txt')).toBeNull();
  });

  it('MED-8: plays a moving picture in the message, and its own button pauses it on the still first frame and plays it again', async () => {
    const m: ChatMessage = { ...msg(1, 'minh', '', at(10)), attachments: [{ ...att('g1', 'image', 'meo.gif'), animated: true }, att('p2')] };
    open({}, [m]);
    await flush();
    const moving = root.querySelector<HTMLElement>('[data-moving="g1"]')!;
    const img = () => moving.querySelector('img')!.getAttribute('src');
    const toggle = () => moving.querySelector<HTMLButtonElement>('[data-moving-toggle]')!;
    expect(img()).toBe('/api/attachments/g1');
    expect(toggle().getAttribute('aria-label')).toBe('Dừng ảnh động');
    toggle().click();
    await flush();
    expect(img()).toBe('/api/attachments/g1/thumb');
    expect(toggle().getAttribute('aria-label')).toBe('Phát ảnh động');
    toggle().click();
    await flush();
    expect(img()).toBe('/api/attachments/g1');
    // A still picture beside it is drawn as before, and the moving one still opens the viewer.
    expect(root.querySelector('[data-pic="p2"] img')!.getAttribute('src')).toBe('/api/attachments/p2/thumb');
    moving.querySelector<HTMLButtonElement>('[data-pic="g1"]')!.click();
    await flush();
    expect(root.querySelector('[data-viewer]')).not.toBeNull();
  });

  it('MED-8: starts a moving picture paused when the device asks for less motion', async () => {
    const match = vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('matchMedia', match);
    try {
      const m: ChatMessage = { ...msg(1, 'minh', '', at(10)), attachments: [{ ...att('g1', 'image', 'meo.gif'), animated: true }] };
      open({}, [m]);
      await flush();
      expect(root.querySelector('[data-moving="g1"] img')!.getAttribute('src')).toBe('/api/attachments/g1/thumb');
      root.querySelector<HTMLButtonElement>('[data-moving-toggle]')!.click();
      await flush();
      expect(root.querySelector('[data-moving="g1"] img')!.getAttribute('src')).toBe('/api/attachments/g1');
    } finally { vi.unstubAllGlobals(); }
  });

  it('SET-7: draws the background this device remembers behind the messages, under them', async () => {
    localStorage.setItem('gom-pattern', 'lotus');
    try {
      open({}, [msg(1, 'minh')]);
      await flush();
      const backdrop = root.querySelector<HTMLElement>('.thread-pane .backdrop')!;
      expect(backdrop.dataset['pattern']).toBe('lotus');
      expect(backdrop.querySelector('.msgs [data-msg="id1"]')).not.toBeNull();
    } finally { localStorage.removeItem('gom-pattern'); }
  });

  it('MED-10: plays a file the server found to be sound in the message, and keeps every other file a card to save', async () => {
    const m: ChatMessage = { ...msg(1, 'minh', '', at(10)), attachments: [{ ...att('f1', 'file', 'bai-hat.mp3'), audio: true }, att('f2', 'file', 'loi-bai-hat.mp3')] };
    open({}, [m]);
    await flush();
    const bubble = root.querySelector('[data-msg="id1"] .bub')!;
    expect(bubble.querySelector('[data-audio="f1"] audio')!.getAttribute('src')).toBe('/api/attachments/f1?play=true');
    expect(bubble.querySelector('[data-audio="f2"]')).toBeNull();   // named .mp3, but not sound to the server: a card, as before
    expect(bubble.querySelector('a.filecard[data-file="f2"]')).not.toBeNull();
  });

  it('MED-7: warns about an app file on its card and asks before saving it; an ordinary file has neither', async () => {
    const m: ChatMessage = { ...msg(1, 'minh', '', at(10)), attachments: [att('f1', 'file', 'thiep_tet.APK'), att('f2', 'file', 'ghi chú.txt')] };
    open({}, [m]);
    await flush();
    const bubble = root.querySelector('[data-msg="id1"] .bub')!;
    expect(bubble.querySelectorAll('[data-app-file-warning]')).toHaveLength(1);
    const plain = bubble.querySelector<HTMLAnchorElement>('[data-file="f2"]')!;
    expect(plain.hasAttribute('data-app-file')).toBe(false);

    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.getAttribute('href')!); });
    const card = bubble.querySelector<HTMLAnchorElement>('[data-file="f1"]')!;
    const tap = new MouseEvent('click', { bubbles: true, cancelable: true });
    card.dispatchEvent(tap);
    await flush();
    expect(tap.defaultPrevented).toBe(true);
    expect(text(root.querySelector('[data-question]')!)).toContain('thiep_tet.APK');
    root.querySelector<HTMLButtonElement>('[data-question-no]')!.click();
    await flush();
    expect(root.querySelector('[data-question]')).toBeNull();
    expect(saved).toEqual([]);

    card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await flush();
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    await flush();
    expect(saved).toEqual(['/api/attachments/f1']);
    expect(root.querySelector('[data-question]')).toBeNull();
    click.mockRestore();
  });

  describe('the picture viewer', () => {
    const viewer = () => root.querySelector<HTMLElement>('[data-viewer]');
    const count = () => text(viewer()!.querySelector('[data-viewer-count]')!);
    const current = () => viewer()!.querySelector('[data-viewer-download]')!.getAttribute('href');
    const press = (key: string) => viewer()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const click = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); await flush(); };
    const minh = { id: 'u-minh', displayName: 'Minh' };
    const listed = (id: string, seq: number, body = `m${seq}`) => ({ attachment: att(id), messageId: `id${seq}`, seq, createdAt: at(10, seq), sender: minh, body });

    it('MED-23: is a dialog that steps through the pictures of a message it cannot find in the list, without going round, and closes with Escape', async () => {
      open({}, [{ ...msg(1, 'minh', 'ảnh', at(10)), attachments: [att('p1'), att('p2'), att('p3')] }]);
      await flush();
      await click('[data-pic="p2"]');
      expect(viewer()!.tagName).toBe('DIALOG');
      expect(viewer()!.querySelectorAll('[data-viewer-slide]')).toHaveLength(3);
      expect(current()).toBe('/api/attachments/p2');
      expect(count()).toBe('2 / 3');
      await click('[data-viewer-next]');
      expect(current()).toBe('/api/attachments/p3');
      expect(root.querySelector('[data-viewer-next]')).toBeNull();   // the newest picture: nothing further
      press('ArrowRight'); await flush(); await flush();
      expect(current()).toBe('/api/attachments/p3');   // and the arrow key does not go round to the first
      press('ArrowLeft'); await flush(); await flush();
      expect(current()).toBe('/api/attachments/p2');
      press('Escape'); await flush();
      expect(viewer()).toBeNull();
    });

    it('MED-19: zooms the picture shown with its buttons, which then is not swiped away or closed by a press beside it, and starts the next one as it is', async () => {
      open({}, [{ ...msg(1, 'minh', 'ảnh', at(10)), attachments: [att('p1'), att('p2')] }]);
      await flush();
      await click('[data-pic="p1"]');
      const slide = (id: string) => viewer()!.querySelector<HTMLElement>(`[data-viewer-slide="${id}"]`)!;
      const measure = (el: HTMLElement) => {
        for (const [k, v] of Object.entries({ clientWidth: 400, clientHeight: 800 })) Object.defineProperty(el, k, { value: v, configurable: true });
        for (const [k, v] of Object.entries({ offsetLeft: 0, offsetTop: 250, offsetWidth: 400, offsetHeight: 300 })) Object.defineProperty(el.querySelector('img')!, k, { value: v, configurable: true });
      };
      measure(slide('p1'));
      await click('[data-zoom-in]');
      expect(text(viewer()!.querySelector('[data-zoom-level]')!)).toBe('150%');
      expect(slide('p1').querySelector('img')!.style.transform).toContain('scale(1.5)');
      expect(viewer()!.querySelector('[data-viewer-track]')!.classList.contains('zoomed')).toBe(true);
      slide('p1').click(); await flush();
      expect(viewer()).not.toBeNull();
      await click('[data-viewer-next]');
      expect(current()).toBe('/api/attachments/p2');
      expect(text(viewer()!.querySelector('[data-zoom-level]')!)).toBe('100%');
      expect(slide('p1').querySelector('img')!.style.transform).toBe('');
      expect(viewer()!.querySelector('[data-viewer-track]')!.classList.contains('zoomed')).toBe(false);
      slide('p2').click(); await flush();
      expect(viewer()).toBeNull();
    });

    it('MED-23: goes on to the pictures of other messages, oldest on the left, with who sent each, when, and its words', async () => {
      const media = vi.fn(async () => ok({ items: [listed('p3', 2, 'cả nhà'), listed('p2', 2, 'cả nhà'), listed('p1', 1, 'hôm qua')], hasMore: false }));
      open({ media }, [{ ...msg(1, 'minh', 'hôm qua'), attachments: [att('p1')] }, { ...msg(2, 'minh', 'cả nhà'), attachments: [att('p3'), att('p2')] }]);
      await flush();
      await click('[data-pic="p3"]');
      expect(media).toHaveBeenCalledWith(C1, 'image', undefined, 'p3');   // the list is asked back to the picture opened
      expect([...viewer()!.querySelectorAll('[data-viewer-slide]')].map((e) => e.getAttribute('data-viewer-slide'))).toEqual(['p1', 'p3', 'p2']);
      expect(count()).toBe('2 / 3');
      expect(text(viewer()!.querySelector('[data-viewer-foot]')!)).toContain('Minh');
      expect(text(viewer()!.querySelector('[data-viewer-caption]')!)).toBe('cả nhà');
      await click('[data-viewer-prev]');
      expect(current()).toBe('/api/attachments/p1');
      expect(text(viewer()!.querySelector('[data-viewer-caption]')!)).toBe('hôm qua');
      expect(root.querySelector('[data-viewer-prev]')).toBeNull();
    });

    it('MED-23: asks for older pictures at the oldest one it has, and steps back into them', async () => {
      const media = vi.fn(async (_c: string, _k: string, before?: number) => ok(before === undefined ? { items: [listed('p5', 5)], hasMore: true } : { items: [listed('p4', 4)], hasMore: false }));
      open({ media }, [{ ...msg(5, 'minh'), attachments: [att('p5')] }]);
      await flush();
      await click('[data-pic="p5"]');
      expect(count()).toBe('1 / 1+');
      await click('[data-viewer-prev]');
      expect(media).toHaveBeenLastCalledWith(C1, 'image', 5, undefined);
      expect(current()).toBe('/api/attachments/p4');
      expect(count()).toBe('1 / 2');
    });

    it('MED-23: brings the list back to an older picture it opens on in one request, not page after page', async () => {
      const media = vi.fn(async (_c: string, _k: string, _before?: number, to?: string) =>
        ok(to === 'p1' ? { items: [listed('p5', 5), listed('p1', 1)], hasMore: false } : { items: [listed('p5', 5)], hasMore: true }));
      open({ media }, [{ ...msg(1, 'minh'), attachments: [att('p1')] }, { ...msg(5, 'minh'), attachments: [att('p5')] }]);
      await flush();
      const before = media.mock.calls.length;   // the side panel, if an earlier test left it open, asks for its own lists
      await click('[data-pic="p1"]');
      const asked = media.mock.calls.slice(before);
      expect(asked).toHaveLength(1);
      expect(asked[0]![3]).toBe('p1');
      expect(current()).toBe('/api/attachments/p1');
      expect(count()).toBe('1 / 2');
    });

    it('MED-23: opens from a picture in the side panel instead of jumping to its message', async () => {
      localStorage.setItem('gom-info', '1');
      try {
        open({ media: vi.fn(async (_c: string, kind: string) => ok({ items: kind === 'image' ? [listed('p9', 9)] : [], hasMore: false })) }, [msg(1, 'minh')]);
        await flush();
        await openRow('media');
        await click('[data-info-pic="p9"]');
        expect(current()).toBe('/api/attachments/p9');
        expect(text(viewer()!.querySelector('[data-viewer-foot]')!)).toContain('Minh');
      } finally { localStorage.removeItem('gom-info'); }
    });

    it('MED-23: follows a swipe: the picture the strip comes to rest on is the current one', async () => {
      const h = open({ media: vi.fn(async () => ok({ items: [listed('p2', 2), listed('p1', 1)], hasMore: false })) }, [{ ...msg(1, 'minh'), attachments: [att('p1')] }, { ...msg(2, 'minh'), attachments: [att('p2')] }]);
      await flush();
      await click('[data-pic="p2"]');
      const track = viewer()!.querySelector<HTMLElement>('[data-viewer-track]')!;
      Object.defineProperty(track, 'clientWidth', { value: 400, configurable: true });
      track.scrollLeft = 0;
      track.dispatchEvent(new Event('scrollend'));
      track.dispatchEvent(new Event('scroll'));
      h.timers.filter((t) => t.ms === 150).at(-1)?.fn();
      await flush();
      expect(current()).toBe('/api/attachments/p1');
    });

    it('UX-5: moves the strip at once on an arrow step, without a sliding animation, even where motion is allowed', async () => {
      const motion = vi.fn(() => ({ matches: true }));
      vi.stubGlobal('matchMedia', motion);
      try {
        open({ media: vi.fn(async () => ok({ items: [listed('p2', 2), listed('p1', 1)], hasMore: false })) }, [{ ...msg(1, 'minh'), attachments: [att('p1')] }, { ...msg(2, 'minh'), attachments: [att('p2')] }]);
        await flush();
        await click('[data-pic="p1"]');
        const track = viewer()!.querySelector<HTMLElement>('[data-viewer-track]')!;
        Object.defineProperty(track, 'clientWidth', { value: 400, configurable: true });
        const slide = vi.fn();
        track.scrollTo = slide as unknown as HTMLElement['scrollTo'];
        track.scrollLeft = 0;
        await click('[data-viewer-next]');
        expect(current()).toBe('/api/attachments/p2');
        expect(track.scrollLeft).toBe(400);
        expect(slide).not.toHaveBeenCalled();
      } finally { vi.unstubAllGlobals(); }
    });

    it('MED-23: closes when the browser closes the dialog (Escape or the Back gesture on a phone), and the conversation stays open', async () => {
      const h = open({}, [{ ...msg(1, 'minh'), attachments: [att('p1')] }]);
      await flush();
      await click('[data-pic="p1"]');
      viewer()!.dispatchEvent(new Event('close'));
      await flush();
      expect(viewer()).toBeNull();
      expect(root.querySelector('[data-msg="id1"]')).not.toBeNull();
      expect(h.nav.push).not.toHaveBeenCalled();
    });

    it('MED-23: has a strip of every picture small, the current one marked, and a click on one goes to it', async () => {
      const media = vi.fn(async () => ok({ items: [listed('p3', 2), listed('p2', 2), listed('p1', 1)], hasMore: false }));
      open({ media }, [{ ...msg(1, 'minh'), attachments: [att('p1')] }, { ...msg(2, 'minh'), attachments: [att('p3'), att('p2')] }]);
      await flush();
      await click('[data-pic="p2"]');
      const thumbs = () => [...viewer()!.querySelectorAll<HTMLButtonElement>('[data-viewer-thumb]')];
      expect(thumbs().map((b) => b.dataset['viewerThumb'])).toEqual(['p1', 'p3', 'p2']);   // oldest on the left, as the pictures above
      expect(thumbs()[0]!.querySelector('img')!.getAttribute('src')).toBe('/api/attachments/p1/thumb');
      expect(thumbs().map((b) => b.getAttribute('aria-current'))).toEqual([null, null, 'true']);
      expect(thumbs()[0]!.getAttribute('aria-label')).toBe('1 / 3');
      await click('[data-viewer-thumb="p1"]');
      expect(current()).toBe('/api/attachments/p1');
      expect(count()).toBe('1 / 3');
      expect(thumbs().map((b) => b.getAttribute('aria-current'))).toEqual(['true', null, null]);
    });

    it('MED-23: asks for older pictures when the oldest small one is chosen', async () => {
      const media = vi.fn(async (_c: string, _k: string, before?: number) => ok(before === undefined ? { items: [listed('p6', 6), listed('p5', 5)], hasMore: true } : { items: [listed('p4', 4)], hasMore: false }));
      open({ media }, [{ ...msg(5, 'minh'), attachments: [att('p5')] }, { ...msg(6, 'minh'), attachments: [att('p6')] }]);
      await flush();
      await click('[data-pic="p6"]');
      await click('[data-viewer-thumb="p5"]');
      expect(media).toHaveBeenLastCalledWith(C1, 'image', 5, undefined);
      expect(count()).toBe('2 / 3');
      expect(viewer()!.querySelector('[data-viewer-thumb="p4"]')).not.toBeNull();
    });

    it('MED-23: closes with the button, and has no arrows and no strip for a single picture', async () => {
      open({}, [{ ...msg(1, 'minh', '', at(10)), attachments: [att('p1')] }]);
      await flush();
      await click('[data-pic="p1"]');
      expect(root.querySelector('[data-viewer-next]')).toBeNull();
      expect(root.querySelector('[data-viewer-prev]')).toBeNull();
      expect(viewer()!.querySelector('[data-viewer-thumbs]')).toBeNull();
      expect(viewer()!.querySelector('[data-viewer-caption]')).toBeNull();   // no words, no caption
      await click('[data-viewer-close]');
      expect(viewer()).toBeNull();
    });

    it('MED-23: passes on just the picture shown, without the words', async () => {
      const copyAttachment = vi.fn(async (_c: string, from: string) => ok(att(`copy-${from}`)));
      const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(9, 'mom', body, at(11), c), clientId }));
      start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], history: { [C1]: [{ ...msg(1, 'minh', 'hai ảnh'), attachments: [att('p1'), att('p2')] }] }, api: { copyAttachment, send } });
      await flush();
      await click('[data-pic="p2"]');
      await click('[data-viewer-forward]');
      expect(viewer()).toBeNull();
      const box = root.querySelector<HTMLInputElement>(`[data-forward-pick="${C2}"]`)!;
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
      await click('[data-forward-send]');
      expect(copyAttachment.mock.calls).toEqual([[C2, 'p2']]);
      expect(send).toHaveBeenCalledWith(C2, expect.any(String), '', undefined, ['copy-p2']);
    });

    it('MED-23: goes to the message of the picture', async () => {
      open({}, [{ ...msg(1, 'minh'), attachments: [att('p1')] }, msg(2, 'mom')]);
      await flush();
      await click('[data-pic="p1"]');
      await click('[data-viewer-goto]');
      expect(viewer()).toBeNull();
      expect(root.querySelector('[data-msg="id1"]')!.classList.contains('found')).toBe(true);
    });

    it('MED-23: stays inside a message still being sent, with no way to pass it on yet, and does not look for it on the server', async () => {
      const h = open({ upload: vi.fn(async () => ok(att('p1'))), send: vi.fn(() => new Promise(() => undefined)) });
      await flush();
      await choose([photo()]);
      submitForm();
      await flush();
      await click('[data-msg="new-1"] [data-pic="p1"]');
      expect(current()).toBe('/api/attachments/p1');
      expect(root.querySelector('[data-viewer-forward]')).toBeNull();
      expect(root.querySelector('[data-viewer-goto]')).toBeNull();
      expect(h.api.media).not.toHaveBeenCalled();
    });

    it('MED-23: closes when the message of the picture shown is taken back', async () => {
      const h = open({}, [{ ...msg(1, 'minh'), attachments: [att('p1')] }]);
      await flush();
      await click('[data-pic="p1"]');
      h.handlers().event(C1, { seq: 2, kind: 'deleted', message: { ...msg(1, 'minh', ''), deleted: true } });
      await flush();
      expect(viewer()).toBeNull();
    });
    it('MED-23: closes when you delete the message of the picture shown for yourself', async () => {
      open({}, [{ ...msg(1, 'minh'), attachments: [att('p1')] }]);
      await flush();
      root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click(); await flush();
      root.querySelector<HTMLButtonElement>('button[data-hide]')!.click(); await flush();
      await click('[data-pic="p1"]');
      root.querySelector<HTMLButtonElement>('[data-confirm-hide]')!.click();
      await flush(); await flush();
      expect(viewer()).toBeNull();
    });

    it('MED-23: shows the new words when the message of the picture is changed', async () => {
      const h = open({ media: vi.fn(async () => ok({ items: [listed('p1', 1, 'cũ')], hasMore: false })) }, [{ ...msg(1, 'minh', 'cũ'), attachments: [att('p1')] }]);
      await flush();
      await click('[data-pic="p1"]');
      h.handlers().event(C1, { seq: 2, kind: 'updated', message: { ...msg(1, 'minh', 'mới'), attachments: [att('p1')], editedAt: at(11) } });
      await flush();
      expect(text(viewer()!.querySelector('[data-viewer-caption]')!)).toBe('mới');
    });
  });

  describe('"Lưu về máy" in the menu', () => {
    const menuOf = async (id: string) => { root.querySelector<HTMLButtonElement>(`[data-msg="${id}"] button[data-menu]`)!.click(); await flush(); };

    it('MED-3: downloads the one picture or file of a message', async () => {
      open({}, [{ ...msg(1, 'minh'), attachments: [att('f1', 'file', 'bảng.xlsx')] }]);
      await flush();
      await menuOf('id1');
      const save = root.querySelector<HTMLAnchorElement>('[data-save]')!;
      expect(save.getAttribute('href')).toBe('/api/attachments/f1');
      expect(save.getAttribute('download')).toBe('bảng.xlsx');
    });

    it('MED-3: is not offered for a message with several, or none', async () => {
      open({}, [{ ...msg(1, 'minh'), attachments: [att('p1'), att('p2')] }, msg(2, 'minh')]);
      await flush();
      await menuOf('id1');
      expect(root.querySelector('[data-save]')).toBeNull();
      root.querySelector<HTMLButtonElement>('.close-menu')!.click();
      await flush();
      await menuOf('id2');
      expect(root.querySelector('[data-save]')).toBeNull();
    });
  });

  describe('pictures and files the owner trimmed', () => {
    const gone = (a: Attachment): Attachment => ({ ...a, removed: true });
    const menuOf = async (id: string) => { root.querySelector<HTMLButtonElement>(`[data-msg="${id}"] button[data-menu]`)!.click(); await flush(); };

    it('OWN-4: shows a placeholder in their place, with nothing to open or download', async () => {
      open({}, [{ ...msg(1, 'minh', ''), attachments: [gone(att('p1')), att('p2'), gone(att('f1', 'file', 'bảng.xlsx'))] }]);
      await flush();
      const bubble = root.querySelector('[data-msg="id1"] .bub')!;
      expect(text(bubble.querySelector('[data-pic-removed="p1"]')!)).toBe('Ảnh không còn khả dụng');
      expect(bubble.querySelector('[data-pic="p1"], img[src*="p1"]')).toBeNull();
      expect(bubble.querySelector('[data-pic="p2"]')).not.toBeNull();
      const file = bubble.querySelector('[data-file-removed="f1"]')!;
      expect(text(file)).toContain('Tệp không còn khả dụng');
      expect(text(file)).toContain('bảng.xlsx');
      expect(file.tagName).toBe('DIV');
      expect(bubble.querySelector('a[href="/api/attachments/f1"]')).toBeNull();
    });

    it('OWN-4: offers neither saving nor passing on a message whose only file is gone, but passes on the words and the rest', async () => {
      const h = open({ conversations: vi.fn(async () => ok([chat(C1, 'Minh', { lastSeq: 2 }), chat(C2, 'Lan')])) }, [
        { ...msg(1, 'minh', ''), attachments: [gone(att('f1', 'file'))] },
        { ...msg(2, 'minh', 'xem nè'), attachments: [gone(att('p1')), att('p2')] },
      ]);
      await flush();
      await menuOf('id1');
      expect(root.querySelector('[data-save]')).toBeNull();
      expect(root.querySelector('[data-forward]')).toBeNull();
      root.querySelector<HTMLButtonElement>('.close-menu')!.click();
      await flush();
      await menuOf('id2');
      root.querySelector<HTMLButtonElement>('button[data-forward]')!.click();
      await flush();
      expect(text(root.querySelector('[data-forward-panel]')!)).toContain('1 ảnh');
      expect(text(root.querySelector('[data-forward-panel]')!)).not.toContain('2 ảnh');
      expect(h.api.copyAttachment).not.toHaveBeenCalled();
    });

    it('OWN-4: leaves a trimmed picture out of the viewer', async () => {
      open({}, [{ ...msg(1, 'minh', ''), attachments: [att('p1'), gone(att('p2')), att('p3')] }]);
      await flush();
      root.querySelector<HTMLButtonElement>('[data-pic="p1"]')!.click();
      await flush(); await flush();
      expect(text(root.querySelector('[data-viewer] [data-viewer-count]')!)).toBe('1 / 2');
    });

    it('OWN-4: asks for the thread and the side lists again when a trim notice arrives, and says what was trimmed', async () => {
      const history: ChatMessage[] = [{ ...msg(1, 'minh', ''), attachments: [att('p1')] }];
      const h = open({}, history);
      await flush();
      expect(h.api.history).toHaveBeenCalledTimes(1);
      const trimmed = { ...msg(2, 'minh', ''), notice: { type: 'filesTrimmed' as const, target: null, before: new Date(2026, 0, 1, 12).toISOString() } };   // noon on 1 January where the test runs, so the day shown is the same in any time zone
      // What the server now says: the picture is a placeholder, and the notice is in the stream.
      history.splice(0, 1, { ...msg(1, 'minh', ''), attachments: [gone(att('p1'))] }, trimmed);
      h.handlers().event(C1, created(trimmed));
      await flush();
      expect(h.api.history).toHaveBeenCalledTimes(2);
      expect(text(root.querySelector('[data-notice]')!)).toBe('Ảnh và tệp gửi đến hết ngày 01/01/2026 đã được dọn');
      expect(root.querySelector('[data-pic-removed="p1"]')).not.toBeNull();
    });

    it('OWN-4: asks again too when old messages were trimmed, and says so', async () => {
      const history: ChatMessage[] = [msg(1, 'minh', 'cũ'), msg(2, 'minh', 'mới')];
      const h = open({}, history);
      await flush();
      const trimmed = { ...msg(3, 'minh', ''), notice: { type: 'messagesTrimmed' as const, target: null, before: new Date(2026, 0, 1, 12).toISOString() } };
      history.splice(0, 1);   // the server no longer has the old one
      history.push(trimmed);
      h.handlers().event(C1, created(trimmed));
      await flush();
      expect(h.api.history).toHaveBeenCalledTimes(2);
      expect(root.querySelector('[data-msg="id1"]')).toBeNull();
      expect(root.querySelector('[data-msg="id2"]')).not.toBeNull();
      expect(text(root.querySelector('[data-notice]')!)).toBe('Tin nhắn gửi đến hết ngày 01/01/2026 đã được dọn');
    });

    it('OWN-4: names the last day trimmed when the cut is at midnight', async () => {
      const trimmed = { ...msg(2, 'minh', ''), notice: { type: 'messagesTrimmed' as const, target: null, before: new Date(2026, 0, 2).toISOString() } };
      open({}, [trimmed]);
      await flush();
      expect(text(root.querySelector('[data-notice]')!)).toBe('Tin nhắn gửi đến hết ngày 01/01/2026 đã được dọn');
    });

    // no requirement: how the page reads and writes what goes to the server or an app
    it('does not ask again for a notice of another kind', async () => {
      const h = open({}, [msg(1, 'minh')]);
      await flush();
      h.handlers().event(C1, created({ ...msg(2, 'minh', ''), notice: { type: 'left', target: null } }));
      await flush();
      expect(h.api.history).toHaveBeenCalledTimes(1);
    });
  });

  it('DLV-9: shows the pictures it has sent while the message is still going, and keeps them in the outbox across a reload', async () => {
    const send = vi.fn(() => new Promise(() => undefined));
    const h = open({ upload: vi.fn(async () => ok(att('p1'))), send });
    await flush();
    await choose([photo()]);
    submitForm();
    await flush();
    expect(root.querySelector('[data-msg="new-1"] .pic img')).not.toBeNull();
    expect(h.outbox.items[0]!.attachments![0]!.id).toBe('p1');
  });

  it('DLV-9: puts back an outbox message with its pictures and sends the same upload ids', async () => {
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(10), c), clientId }));
    start({
      path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [] }, api: { send },
      outbox: [{ conversation: C1, clientId: 'old-1', body: '', createdAt: at(9), attachments: [att('p9')] }],
    });
    await flush();
    expect(send).toHaveBeenCalledWith(C1, 'old-1', '', undefined, ['p9']);
  });

  describe('the side panel list, from the server', () => {
    const item = (id: string, seq: number, kind: 'image' | 'file' = 'image', name = 'a.webp') => ({ attachment: att(id, kind, name), messageId: `m${seq}`, seq, createdAt: at(10), sender: { id: 'u-minh', displayName: 'Minh' }, body: '' });
    const served = (images: ReturnType<typeof item>[], files: ReturnType<typeof item>[], hasMoreImages = false) =>
      vi.fn(async (_c: string, kind: 'image' | 'file', before?: number) =>
        ok({ items: (kind === 'image' ? images : files).filter((i) => before === undefined || i.seq < before), hasMore: kind === 'image' && before === undefined && hasMoreImages }));
    const panel = () => { localStorage.setItem('gom-info', '1'); };
    afterEach(() => localStorage.removeItem('gom-info'));

    it('MED-20: lists the pictures and files the server names, not only what the thread has loaded', async () => {
      panel();
      const media = served([item('p1', 9)], [item('f1', 8, 'file', 'bảng.xlsx')]);
      open({ media }, [msg(1, 'minh', 'xin chào')]);   // the thread itself has no attachment at all
      await flush();
      await openRow('media');
      expect(media).toHaveBeenCalledWith(C1, 'image', undefined, undefined);
      expect(media).toHaveBeenCalledWith(C1, 'file', undefined, undefined);
      expect(root.querySelector('[data-info-media] [data-info-pic="p1"]')).not.toBeNull();
      expect(text(root.querySelector('[data-info-files]')!)).toContain('bảng.xlsx');
      expect(root.querySelector('[data-info-more]')).toBeNull();
    });

    it('MED-20: asks for the next page after the last item shown, and adds it', async () => {
      panel();
      const media = vi.fn(async (_c: string, kind: 'image' | 'file', before?: number) =>
        ok(kind === 'file' ? { items: [], hasMore: false }
          : before === undefined ? { items: [item('p9', 9), item('p8', 8)], hasMore: true } : { items: [item('p7', 7)], hasMore: false }));
      open({ media });
      await flush();
      await openRow('media');
      expect(root.querySelectorAll('[data-info-pic]')).toHaveLength(2);
      root.querySelector<HTMLButtonElement>('[data-info-more="image"]')!.click();
      await flush();
      expect(media).toHaveBeenLastCalledWith(C1, 'image', 8, undefined);
      expect([...root.querySelectorAll('[data-info-pic]')].map((e) => e.getAttribute('data-info-pic'))).toEqual(['p9', 'p8', 'p7']);
      expect(root.querySelector('[data-info-more]')).toBeNull();
    });

    it('MED-20: asks only when the panel is open, and again nothing on a second look', async () => {
      const media = served([item('p1', 9)], []);
      open({ media });
      await flush();
      expect(media).not.toHaveBeenCalled();
      root.querySelector<HTMLButtonElement>('[data-info]')!.click();
      await flush();
      expect(media).toHaveBeenCalledTimes(2);
      root.querySelector<HTMLButtonElement>('[data-info]')!.click();
      root.querySelector<HTMLButtonElement>('[data-info]')!.click();
      await flush();
      expect(media).toHaveBeenCalledTimes(2);
    });

    it('MED-20: adds the pictures of a new message and drops those of a message taken back, as they happen', async () => {
      panel();
      const h = open({ media: served([item('p1', 1)], []) }, [msg(1, 'minh', 'a')]);
      await flush();
      await openRow('media');
      h.handlers().event(C1, { seq: 2, kind: 'created', message: { ...msg(2, 'minh', ''), attachments: [att('p2')] } });
      await flush();
      expect([...root.querySelectorAll('[data-info-pic]')].map((e) => e.getAttribute('data-info-pic'))).toEqual(['p2', 'p1']);
      h.handlers().event(C1, { seq: 3, kind: 'deleted', message: { ...msg(2, 'minh', ''), deleted: true } });
      await flush();
      expect([...root.querySelectorAll('[data-info-pic]')].map((e) => e.getAttribute('data-info-pic'))).toEqual(['p1']);
    });

    it('MED-20: shows nothing, and no error, when the list cannot be fetched', async () => {
      panel();
      open({ media: vi.fn(async () => fail('server', 500)) });
      await flush();
      expect(root.querySelector('[data-info-panel]')).not.toBeNull();
      expect(root.querySelector('[data-info-media]')).toBeNull();
      expect(root.querySelector('[data-info-files]')).toBeNull();
      expect(root.querySelector('.error')).toBeNull();
    });
  });
});

describe('chat: addresses in messages', () => {
  const open = (body: string) => start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: [msg(1, 'minh', body)] } });

  it('MSG-19: makes an address a link that opens in a new tab without telling that site who sent you', async () => {
    open('xem https://example.com/a?b=1, nhé');
    await flush();
    const link = root.querySelector<HTMLAnchorElement>('[data-msg="id1"] a.ext')!;
    expect(link.getAttribute('href')).toBe('https://example.com/a?b=1');
    expect(link.textContent).toBe('https://example.com/a?b=1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(text(root.querySelector('[data-msg="id1"] .txt')!)).toBe('xem https://example.com/a?b=1, nhé');
  });

  it('MSG-19: leaves a javascript address and an address with a password in front as plain words', async () => {
    open('javascript:alert(1) https://google.com@evil.example/');
    await flush();
    expect(root.querySelector('[data-msg="id1"] a')).toBeNull();
  });

  it('MSG-19: does not turn what is written in the box or a quoted snippet into a link', async () => {
    open('chỉ là chữ');
    await flush();
    compose('https://example.com');
    expect(root.querySelector('textarea')!.value).toBe('https://example.com');
    expect(root.querySelector('.composer a')).toBeNull();
  });

  it('MSG-19: keeps the message menu away from an address on a right click, so the browser can offer to copy it', async () => {
    open('https://example.com/x');
    await flush();
    const on = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    root.querySelector('[data-msg="id1"] a.ext')!.dispatchEvent(on);
    expect(on.defaultPrevented).toBe(false);
    expect(root.querySelector('.menu')).toBeNull();
    const off = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    root.querySelector('[data-msg="id1"] .bub')!.dispatchEvent(off);
    expect(off.defaultPrevented).toBe(true);
  });
});

describe('chat: notices in a group', () => {
  const G = '33333333-3333-4333-8333-333333333333';
  const group = (extra: Partial<Conversation> = {}): Conversation => ({ id: G, kind: 'group', title: 'Nhóm', peer: null, lastSeq: 2, lastReadSeq: 2, unread: 0, lastMessage: { seq: 1, body: 'tin cuối', createdAt: at(10), sender: { id: 'u-minh', displayName: 'Minh' } }, memberCount: 3, ...extra });
  const notice = (seq: number, type: 'added' | 'left' | 'renamed', by: 'mom' | 'minh' = 'minh', target?: { id: string; displayName: string }, title?: string): ChatMessage =>
    ({ ...msg(seq, by, '', at(10, seq), G), notice: { type, target: target ?? null, title: title ?? null } });
  const open = (history: ChatMessage[]) => start({ path: `/c/${G}`, chats: [group()], history: { [G]: history } });

  it("GRP-12: draws a group's own picture in the list and the header", async () => {
    start({ path: `/c/${G}`, chats: [group({ avatar: 'pic-g' })], history: { [G]: [] } });
    await flush();
    const pictures = [...root.querySelectorAll<HTMLImageElement>('.av img')].map((i) => i.getAttribute('src'));
    expect(pictures.filter((src) => src === '/api/avatars/pic-g?moving=1').length).toBeGreaterThanOrEqual(2);
  });

  it('GRP-10: draws a notice as a line between the messages, in words, not as a bubble', async () => {
    open([msg(1, 'minh', 'tin', at(10), G), notice(2, 'added', 'minh', { id: 'u-bao', displayName: 'Bảo' })]);
    await flush();
    const line = root.querySelector('[data-notice]')!;
    expect(text(line)).toBe('Minh đã thêm Bảo vào nhóm');
    expect(root.querySelectorAll('[data-msg]')).toHaveLength(1);   // the notice is not a bubble
    expect(root.querySelector('[data-notice] .tools, [data-notice] .menu-btn')).toBeNull();
  });

  it('GRP-10: says "Bạn" and "bạn" when it is about you', async () => {
    open([notice(1, 'added', 'mom', { id: 'u-mom', displayName: 'Mẹ' }), notice(2, 'renamed', 'mom', undefined, 'Nhà mình')]);
    await flush();
    expect([...root.querySelectorAll('[data-notice]')].map((n) => text(n))).toEqual(['Bạn đã thêm bạn vào nhóm', 'Bạn đã đổi tên nhóm thành "Nhà mình"']);
  });

  it('MSG-37: puts no tick or seen line on a notice of yours, even when it is the newest thing you did', async () => {
    const h = start({
      path: `/c/${G}`, chats: [group()], history: { [G]: [msg(1, 'mom', 'tin', at(10), G), notice(2, 'renamed', 'mom', undefined, 'Tên mới')] },
      api: { reads: vi.fn(async () => ok({ enabled: true, reads: [{ userId: 'u-a', seq: 9 }] })) },
    });
    await flush();
    expect(root.querySelector('[data-notice] .tick')).toBeNull();
    expect(text(root.querySelector('.seen')!.lastElementChild!)).toBe('Đã xem bởi 1');
    expect(root.querySelector('[data-msg="id1"] .tick')).not.toBeNull();
    expect(h.api.reads).toHaveBeenCalled();
  });

  it('GRP-10: does not change the list preview, count as unread, or offer "new messages" when a notice arrives live', async () => {
    const h = start({ chats: [group()], history: {} });
    await flush();
    const before = text(rows()[0]!.querySelector('.pv')!);
    h.handlers().event(G, created(notice(3, 'left', 'minh')));
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe(before);
    expect(rows()[0]!.querySelector('.badge')).toBeNull();
  });

  it('GRP-10: shows a notice that arrives live in the open thread without a "new messages" jump button', async () => {
    const h = open([msg(1, 'minh', 'tin', at(10), G)]);
    await flush();
    h.handlers().event(G, created(notice(2, 'left', 'minh')));
    await flush();
    expect(text(root.querySelector('[data-notice]')!)).toBe('Minh đã rời nhóm');
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
  });
});

describe("chat: someone's card", () => {
  const G = C1;
  const group = chat(G, 'Nhà', { kind: 'group', peer: null, memberCount: 3, lastSeq: 1 });
  const member = (id: string, displayName: string, extra: Partial<import('../Scripts/api.js').GroupMember> = {}) =>
    ({ id, displayName, isMe: false, isFriend: false, gomId: null, request: 'none' as const, role: 'member' as const, ...extra });
  const cardOf = (extra: Partial<import('../Scripts/api.js').PersonCard> = {}) =>
    ({ id: 'u-minh', displayName: 'Minh', gomId: null, friend: 'none' as const, commonGroups: [{ id: G, title: 'Nhà', memberCount: 3 }], ...extra });
  const card = () => root.querySelector<HTMLElement>('[data-person-card]');
  const click = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); await flush(); };
  const inGroup = (api: Record<string, unknown> = {}) => start({ path: `/c/${G}`, chats: [group, chat(C2, 'Lan')], history: { [G]: [msg(1, 'minh', 'chào')] }, api });

  it('CON-10: shows their cover behind the picture and what they say about themself', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf({ cover: 'c1', about: 'Ở Đà Lạt\nthích cây' }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(text(card()!)).toContain('Thông tin tài khoản');
    expect(card()!.querySelector('img.pf-cover')!.getAttribute('src')).toBe('/api/covers/c1');
    expect(card()!.querySelector('[data-card-about]')!.textContent).toBe('Ở Đà Lạt\nthích cây');
  });

  it('MED-19: opens their picture or cover large when it is pressed', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf({ avatar: 'p7', cover: 'c1' }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    const large = () => document.querySelector<HTMLElement>('[data-picture-viewer]');
    for (const [press, src] of [['[data-card-picture]', '/api/avatars/p7/large'], ['[data-card-cover]', '/api/covers/c1']] as const) {
      await click(press);
      expect(large()!.querySelector('img')!.getAttribute('src')).toBe(src);
      large()!.querySelector<HTMLButtonElement>('[data-viewer-close]')!.click();
      expect(large()).toBeNull();
      expect(card()).not.toBeNull();
    }
  });

  it('CON-10: asks for a still picture, as large, where the device asks for less motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-motion'), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      inGroup({ person: vi.fn(async () => ok(cardOf({ avatar: 'p7' }))) });
      await flush();
      await click('[data-sender="u-minh"]');
      await click('[data-card-picture]');
      expect(document.querySelector('[data-picture-viewer] img')!.getAttribute('src')).toBe('/api/avatars/p7/large?still=1');
      document.querySelector<HTMLButtonElement>('[data-picture-viewer] [data-viewer-close]')!.click();
    } finally { vi.unstubAllGlobals(); }
  });

  it('CON-10: has nothing to open for initials and a plain band', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf({ avatar: null, cover: null }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(card()!.querySelector('[data-card-picture], [data-card-cover]')).toBeNull();
  });

  it('CON-10: keeps its shape with a plain band when they have no cover, and says nothing of an empty "Giới thiệu"', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf({ cover: null, about: null }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(card()!.querySelector('svg.pf-cover')).not.toBeNull();
    expect(card()!.querySelector('[data-card-about]')).toBeNull();
    expect(text(card()!)).not.toContain('Giới thiệu');
  });

  it("GRP-2: opens from a sender's name in a group, without their Gom ID, and asks to be friends through that group", async () => {
    let state: 'none' | 'sent' = 'none';
    const person = vi.fn(async () => ok(cardOf({ friend: state })));
    const askMember = vi.fn(async () => { state = 'sent'; return ok({ status: 'pending' }); });
    inGroup({ person, askMember });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(person).toHaveBeenCalledWith('u-minh');
    expect(card()!.tagName).toBe('DIALOG');
    expect(text(card()!)).toContain('Minh');
    expect(text(card()!)).not.toContain('@');
    await click('[data-card-befriend]');
    expect(askMember).toHaveBeenCalledWith(G, 'u-minh');
    expect(card()!.querySelector('[data-card-sent]')).not.toBeNull();
    expect(card()!.querySelector('[data-card-befriend]')).toBeNull();
  });

  it('CON-10: shows their large picture, which may move, on the card', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf({ avatar: 'p7' }))) });
    await flush();
    await click('[data-avatar="u-minh"]');
    expect(card()!.querySelector('.pf-who img')!.getAttribute('src')).toBe('/api/avatars/p7/large');
  });

  it("CON-10: opens from the sender's picture beside their last message, the same card as the name", async () => {
    const person = vi.fn(async () => ok(cardOf()));
    inGroup({ person });
    await flush();
    const pic = root.querySelector<HTMLElement>('[data-avatar="u-minh"]')!;
    expect(pic.tagName).toBe('BUTTON');
    expect(pic.getAttribute('aria-label')).toBe('Minh');
    await click('[data-avatar="u-minh"]');
    expect(person).toHaveBeenCalledWith('u-minh');
    expect(text(card()!)).toContain('Minh');
  });

  it('CON-10: offers to accept a request they sent', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf({ friend: 'received' }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(text(card()!.querySelector('[data-card-befriend]')!)).toBe('Chấp nhận kết bạn');
  });

  it('CON-10: closes with a click or tap outside it, on its shade, but not with one inside it', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf())) });
    await flush();
    await click('[data-sender="u-minh"]');
    const dialog = card()!;
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({ left: 100, right: 400, top: 100, bottom: 500, width: 300, height: 400, x: 100, y: 100, toJSON: () => ({}) });
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 250, clientY: 300 }));   // its own padding
    await flush();
    expect(card()).not.toBeNull();
    card()!.querySelector('h2')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));   // something in it
    await flush();
    expect(card()).not.toBeNull();
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 300 }));   // the shade
    await flush();
    expect(card()).toBeNull();
  });

  it('CON-10: opens from a member of the side panel, but not for yourself', async () => {
    localStorage.setItem('gom-info', '1');
    try {
      const person = vi.fn(async () => ok(cardOf()));
      inGroup({ person, groupMembers: vi.fn(async () => ok([member('u-mom', 'Mẹ', { isMe: true, role: 'leader' }), member('u-minh', 'Minh')])) });
      await flush();
      await click('[data-group-row="members"]');
      expect(root.querySelector('[data-open-card="u-mom"]')).toBeNull();
      await click('[data-open-card="u-minh"]');
      expect(person).toHaveBeenCalledWith('u-minh');
      expect(card()).not.toBeNull();
    } finally { localStorage.removeItem('gom-info'); }
  });

  it('FRD-14: blocks a group member who is not a friend, by their id, after a question that says what stays', async () => {
    const person = vi.fn(async () => ok(cardOf()));
    const blockById = vi.fn(async () => ok(undefined));
    const block = vi.fn(async () => ok(undefined));
    inGroup({ person, blockById, block });
    await flush();
    await click('[data-sender="u-minh"]');
    await click('[data-card-block]');
    expect(blockById).not.toHaveBeenCalled();
    const asked = text(card()!.querySelector('[data-card-ask]')!);
    // FRD-16: it says so before the act.
    expect(asked).toContain('không nhận thông báo');
    expect(asked).toContain('vẫn hiện');
    expect(asked).not.toContain('không còn là bạn');
    person.mockImplementation(async () => ok(cardOf({ blocked: true })));
    await click('[data-card-yes]');
    expect(blockById).toHaveBeenCalledTimes(1);
    expect(blockById).toHaveBeenCalledWith('u-minh');
    expect(block).not.toHaveBeenCalled();
    expect(card()!.querySelector('[data-card-block]')).toBeNull();
    expect(card()!.querySelector('[data-card-unblock]')).not.toBeNull();
  });

  it('UX-41: on a card, reporting is a button after everything the card says, not an underlined link', async () => {
    start({ path: `/c/${G}`, chats: [group], history: { [G]: [msg(1, 'minh', 'chào')] }, api: { person: vi.fn(async () => ok(cardOf({ about: 'Ở Đà Lạt' }))) }, report: vi.fn() });
    await flush();
    await click('[data-sender="u-minh"]');
    const report = card()!.querySelector<HTMLButtonElement>('[data-card-report]')!;
    expect(report.classList).toContain('btn');
    expect(report.classList).not.toContain('linkish');
    expect(report).toBe([...card()!.querySelectorAll('button')].at(-1));
  });

  it('FRD-15: a blocked person\'s card offers to unblock by id, and neither to block again nor to befriend', async () => {
    const unblock = vi.fn(async () => ok(undefined));
    inGroup({ person: vi.fn(async () => ok(cardOf({ blocked: true }))), unblock });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(card()!.querySelector('[data-card-befriend]')).toBeNull();
    expect(card()!.querySelector('[data-card-block]')).toBeNull();
    await click('[data-card-unblock]');
    expect(unblock).toHaveBeenCalledWith('u-minh');
  });

  it("CON-10: a friend's card has their Gom ID, and \"Nhắn tin\" opens your 1:1 conversation", async () => {
    const h = inGroup({ person: vi.fn(async () => ok(cardOf({ gomId: 'minh', friend: 'friends' }))), openDirect: vi.fn(async () => ok({ id: C2 })) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(text(card()!)).toContain('@minh');
    await click('[data-card-message]');
    expect(h.api.openDirect).toHaveBeenCalledWith('minh');
    expect(h.nav.path).toBe(`/c/${C2}`);
    expect(card()).toBeNull();
  });

  it('FRD-9: asks before unfriending, and does nothing on "Không"', async () => {
    const h = inGroup({ person: vi.fn(async () => ok(cardOf({ gomId: 'minh', friend: 'friends' }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    await click('[data-card-unfriend]');
    expect(text(card()!.querySelector('[data-card-ask]')!)).toContain('Xóa bạn với Minh?');
    await click('[data-card-no]');
    expect(h.api.unfriend).not.toHaveBeenCalled();
    await click('[data-card-unfriend]');
    await click('[data-card-yes]');
    expect(h.api.unfriend).toHaveBeenCalledWith('minh');
  });

  it('FRD-9: asks before blocking', async () => {
    const h = inGroup({ person: vi.fn(async () => ok(cardOf({ gomId: 'minh', friend: 'friends' }))) });
    await flush();
    await click('[data-sender="u-minh"]');
    await click('[data-card-block]');
    expect(text(card()!.querySelector('[data-card-ask]')!)).toContain('Chặn Minh?');
    await click('[data-card-yes]');
    expect(h.api.block).toHaveBeenCalledWith('minh');
  });

  it('CON-10: offers no unfriending or "Nhắn tin" to someone who is not a friend', async () => {
    inGroup({ person: vi.fn(async () => ok(cardOf())) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(card()!.querySelector('[data-card-unfriend]')).toBeNull();
    expect(card()!.querySelector('[data-card-message]')).toBeNull();
  });

  it('CON-10: opens the same card from the header\'s picture as from the name', async () => {
    start({ path: `/c/${C2}`, chats: [chat(C2, 'Minh')], history: { [C2]: [msg(1, 'minh', 'chào', at(10, 1), C2)] },
      api: { person: vi.fn(async () => ok(cardOf({ gomId: 'minh', friend: 'friends' }))) } });
    await flush();
    await click('[data-peer-card-pic]');
    expect(card()).not.toBeNull();
    expect(text(card()!)).toContain('Minh');
  });

  it('CON-10: lists the groups you share, and one opens that group', async () => {
    const h = start({ path: `/c/${C2}`, chats: [group, chat(C2, 'Minh')], history: { [C2]: [msg(1, 'minh', 'chào', at(10, 1), C2)], [G]: [] },
      api: { person: vi.fn(async () => ok(cardOf({ gomId: 'minh', friend: 'friends' }))) } });
    await flush();
    await click('[data-peer-card]');
    expect(text(card()!)).toContain('Nhóm chung (1)');
    await click(`[data-card-group="${G}"]`);
    expect(card()).toBeNull();
    expect(h.nav.path).toBe(`/c/${G}`);
  });

  it("MSG-21: a 1:1 conversation's header says only the Gom ID; the groups you share stay in the info panel", async () => {
    const person = vi.fn(async () => ok(cardOf({ gomId: 'minh', friend: 'friends', commonGroups: [{ id: G, title: 'Nhà', memberCount: 3 }, { id: 'g2', title: 'Lớp', memberCount: 9 }] })));
    start({ path: `/c/${C2}`, chats: [chat(C2, 'Minh')], history: { [C2]: [] }, api: { person } });
    await flush(); await flush();
    expect(person).toHaveBeenCalledWith('u-minh');
    const line = text(root.querySelector('[data-peer-card]')!);
    expect(line).toContain('@minh');
    expect(line).not.toContain('nhóm chung');
  });

  it("MSG-21: a 1:1 conversation's header shows no Gom ID once you are no longer friends, and no stray @", async () => {
    const person = vi.fn(async () => ok(cardOf({ gomId: null, friend: 'none', commonGroups: [{ id: G, title: 'Nhà', memberCount: 3 }] })));
    const former = chat(C2, 'Minh', { peer: { id: 'u-minh', gomId: null, displayName: 'Minh' } });
    start({ path: `/c/${C2}`, chats: [former], history: { [C2]: [] }, api: { person } });
    await flush(); await flush();
    const line = text(root.querySelector('[data-peer-card]')!);
    expect(line).not.toContain('nhóm chung');
    expect(line).not.toContain('@');
  });

  it('CON-10: says so when the card cannot be had, and closes when the browser closes the dialog', async () => {
    inGroup({ person: vi.fn(async () => fail('unknown', 404)) });
    await flush();
    await click('[data-sender="u-minh"]');
    expect(card()!.querySelector('.err, [role="alert"]')).not.toBeNull();
    card()!.dispatchEvent(new Event('close'));
    await flush();
    expect(card()).toBeNull();
  });
});

describe('chat: the side panel of a group', () => {
  const G = C1;
  const group = chat(G, 'Nhà', { kind: 'group', peer: null, memberCount: 2 });
  const me_ = { id: 'u-mom', displayName: 'Mẹ', isMe: true, isFriend: false, gomId: 'mom', request: 'none' as const };
  const minh = { id: 'u-minh', displayName: 'Minh', isMe: false, isFriend: true, gomId: 'minh', request: 'none' as const, role: 'member' as const };
  const openPanel = (role: 'leader' | 'member', api: Record<string, unknown> = {}) => {
    localStorage.setItem('gom-info', '1');
    let left = false;
    return start({ path: `/c/${G}`, history: { [G]: [] }, api: {
      groupMembers: vi.fn(async () => ok([{ ...me_, role }, minh])),
      conversations: vi.fn(async () => ok(left ? [chat(C2, 'Lan')] : [structuredClone(group), chat(C2, 'Lan')])),
      leaveGroup: vi.fn(async () => { left = true; return ok(undefined); }),
      ...api } });
  };
  afterEach(() => localStorage.removeItem('gom-info'));
  const click = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); await flush(); };

  it('GRP-14: adds people from the members view, without leaving the conversation', async () => {
    openPanel('member');
    await flush();
    await click('[data-group-row="members"]');
    expect(root.querySelector('a[href^="/groups/"]')).toBeNull();
    expect(root.querySelector('[data-group-add]')).not.toBeNull();
  });

  describe('changes made in place', () => {
    const fr = (gomId: string, displayName: string) => ({ gomId, displayName });
    const lists = { friends: [fr('minh', 'Minh'), fr('tuan', 'Tuấn'), fr('hanh', 'Hạnh')], incoming: [], outgoing: [] };
    const dialog = () => root.querySelector<HTMLElement>('[data-group-dialog]');
    const withRoles = (...rest: Array<ReturnType<typeof Object.assign>>) => ({ groupMembers: vi.fn(async () => ok(rest)) });
    const lan = { id: 'u-lan', displayName: 'Lan', isMe: false, isFriend: true, gomId: 'lan', request: 'none' as const, role: 'deputy' as const };

    it('GRP-9, GRP-12: shows no pencil and no camera to a plain member', async () => {
      openPanel('member'); await flush();
      expect(root.querySelector('[data-group-rename]')).toBeNull();
      expect(root.querySelector('[data-group-picture]')).toBeNull();
    });

    it('GRP-9, GRP-12: shows the pencil and the camera to the leader', async () => {
      openPanel('leader'); await flush();
      expect(root.querySelector('[data-group-rename]')).not.toBeNull();
      expect(root.querySelector('[data-group-picture]')).not.toBeNull();
    });

    it('GRP-9, GRP-14: renames from a small dialog, asking the server once and closing', async () => {
      const h = openPanel('leader', { renameGroup: vi.fn(async () => ok(undefined)) }); await flush();
      await click('[data-group-rename]');
      expect(dialog()).not.toBeNull();
      const form = dialog()!.querySelector<HTMLFormElement>('[data-rename]')!;
      expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);   // unchanged
      fill(form, 'input[name="title"]', '  Nhà mới ');
      await flush();
      form.requestSubmit(); await flush(); await flush();
      expect(h.api.renameGroup).toHaveBeenCalledOnce();
      expect(h.api.renameGroup).toHaveBeenCalledWith(G, 'Nhà mới');
      expect(dialog()).toBeNull();
    });

    it('GRP-12: takes the picture away from the camera\'s menu', async () => {
      const h = openPanel('leader', { removeGroupAvatar: vi.fn(async () => ok(undefined)),
        conversations: vi.fn(async () => ok([{ ...structuredClone(group), avatar: 'pic1' }, chat(C2, 'Lan')])) }); await flush();
      await click('[data-group-picture]');
      expect(root.querySelector('[data-group-picture-choose]')).not.toBeNull();
      await click('[data-group-picture-remove]');
      expect(h.api.removeGroupAvatar).toHaveBeenCalledWith(G);
    });

    it('GRP-14, GRP-3: adds friends who are not in it yet: search, tick, one press, and no one already inside is offered', async () => {
      const h = openPanel('leader', { friends: vi.fn(async () => ok(lists)), addMember: vi.fn(async () => ok({ status: 'added' })) }); await flush();
      await click('[data-group-row="members"]');
      await click('[data-group-add]');
      expect([...dialog()!.querySelectorAll('[data-addable]')].map((e) => e.getAttribute('data-addable'))).toEqual(['tuan', 'hanh']);
      expect(dialog()!.querySelector<HTMLButtonElement>('[data-add-confirm]')!.disabled).toBe(true);
      fill(dialog()!, '[data-add-search]', 'tuan'); await flush();
      expect(dialog()!.querySelectorAll('[data-addable]')).toHaveLength(1);
      const box = dialog()!.querySelector<HTMLInputElement>('[data-addable="tuan"] input')!;
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); await flush();
      expect(text(dialog()!.querySelector('[data-add-confirm]')!)).toBe('Thêm 1 người');
      await click('[data-add-confirm]');
      expect(h.api.addMember).toHaveBeenCalledWith(G, 'tuan');
      expect(dialog()).toBeNull();
    });

    it('GRP-8: says a group that asks for approval will wait, after adding', async () => {
      openPanel('leader', { friends: vi.fn(async () => ok(lists)), addMember: vi.fn(async () => ok({ status: 'pending' })) }); await flush();
      await click('[data-group-row="members"]');
      await click('[data-group-add]');
      const box = dialog()!.querySelector<HTMLInputElement>('[data-addable="tuan"] input')!;
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); await flush();
      await click('[data-add-confirm]');
      expect(text(root.querySelector('[data-add-status]')!)).toContain('chờ');
    });

    it('GRP-14, GRP-8: removes someone after a question that offers to keep them out, and drops the question on Hủy', async () => {
      const h = openPanel('leader', { removeMember: vi.fn(async () => ok(undefined)) }); await flush();
      await click('[data-group-row="members"]');
      await click('[data-manage="u-minh"]');
      await click('[data-remove]');
      expect(text(dialog()!)).toContain('Xóa Minh khỏi nhóm?');
      await click('[data-cancel-sure]');
      expect(dialog()).toBeNull();
      expect(h.api.removeMember).not.toHaveBeenCalled();
      await click('[data-manage="u-minh"]');
      await click('[data-remove]');
      const ban = dialog()!.querySelector<HTMLInputElement>('[data-ban]')!;
      ban.checked = true; ban.dispatchEvent(new Event('change', { bubbles: true }));
      await click('[data-confirm-sure]');
      expect(h.api.removeMember).toHaveBeenCalledWith(G, 'u-minh', true);
      expect(dialog()).toBeNull();
    });

    it('GRP-14, GRP-4: hands over and makes a deputy from the same menu, for the leader', async () => {
      const h = openPanel('leader', { handOver: vi.fn(async () => ok(undefined)), setRole: vi.fn(async () => ok(undefined)) }); await flush();
      await click('[data-group-row="members"]');
      await click('[data-manage="u-minh"]');
      await click('[data-make-deputy]');
      expect(h.api.setRole).toHaveBeenCalledWith(G, 'u-minh', 'deputy');
      await click('[data-manage="u-minh"]');
      await click('[data-hand-over]');
      expect(text(dialog()!)).toContain('Chuyển quyền trưởng nhóm cho Minh?');
      await click('[data-confirm-sure]');
      expect(h.api.handOver).toHaveBeenCalledWith(G, 'u-minh');
    });

    it('GRP-4: gives a deputy a menu only on plain members, and without handing over', async () => {
      openPanel('member', withRoles({ ...me_, role: 'deputy' }, minh, lan)); await flush();
      await click('[data-group-row="members"]');
      expect(root.querySelector('[data-manage="u-minh"]')).not.toBeNull();
      expect(root.querySelector('[data-manage="u-lan"]')).toBeNull();
      await click('[data-manage="u-minh"]');
      expect(root.querySelector('[data-hand-over]')).toBeNull();
      expect(root.querySelector('[data-make-deputy]')).toBeNull();
      expect(root.querySelector('[data-remove]')).not.toBeNull();
    });

    it('GRP-12: sets a new picture from the file the camera menu asks for, and shows the group with it', async () => {
      const setGroupAvatar = vi.fn(async () => ok({ avatar: 'pic-2' }));
      openPanel('leader', { setGroupAvatar }); await flush();
      const input = root.querySelector<HTMLInputElement>('[data-group-picture-file]')!;
      const file = new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 50 && document.querySelector('[data-crop-image]') === null; i++) await new Promise((r) => setTimeout(r, 5));
      expect(setGroupAvatar).not.toHaveBeenCalled();
      document.querySelector<HTMLButtonElement>('[data-crop-save]')!.click();
      await flush(); await flush();
      expect(setGroupAvatar).toHaveBeenCalledWith(G, file, undefined);
    });

    const ask = (id: string, name: string, by: string) => ({ id, displayName: name, by: { id: 'u-minh', displayName: by } });
    const manage = { joinRequests: vi.fn(async () => ok({ requests: [ask('r1', 'Hạnh', 'Minh')] })), bans: vi.fn(async () => ok({ bans: [{ id: 'b1', displayName: 'Khách' }] })) };

    it('GRP-8: shows "Quản lý nhóm" with a count of what waits to the leader, and nothing of it to a plain member', async () => {
      openPanel('leader', manage); await flush(); await flush();
      expect(text(root.querySelector('[data-group-row="manage"]')!)).toContain('1');
      root.querySelector<HTMLButtonElement>('[data-group-row="manage"]')!.click(); await flush();
      expect(text(root.querySelector('[data-request="r1"]')!)).toContain('Hạnh');
      expect(text(root.querySelector('[data-request="r1"]')!)).toContain('Minh');
      expect(root.querySelector('[data-ban-row="b1"]')).not.toBeNull();
    });

    it('GRP-4: does not offer "Quản lý nhóm" to a plain member', async () => {
      openPanel('member', manage); await flush(); await flush();
      expect(root.querySelector('[data-group-row="manage"]')).toBeNull();
    });

    it('GRP-8: approves and declines a request, and lets only the leader lift a ban', async () => {
      const joinRequests = vi.fn().mockResolvedValueOnce(ok({ requests: [ask('r1', 'Hạnh', 'Minh'), ask('r2', 'Vy', 'Minh')] })).mockResolvedValue(ok({ requests: [ask('r2', 'Vy', 'Minh')] }));
      const h = openPanel('leader', { ...manage, joinRequests, approveRequest: vi.fn(async () => ok(undefined)), declineRequest: vi.fn(async () => ok(undefined)), unban: vi.fn(async () => ok(undefined)) });
      await flush(); await flush();
      await click('[data-group-row="manage"]');
      await click('[data-request="r1"] [data-approve]');
      expect(h.api.approveRequest).toHaveBeenCalledWith(G, 'r1');
      expect(root.querySelector('[data-request="r1"]')).toBeNull();   // the list is asked for again
      await click('[data-request="r2"] [data-decline]');
      expect(h.api.declineRequest).toHaveBeenCalledWith(G, 'r2');
      await click('[data-unban]');
      expect(h.api.unban).toHaveBeenCalledWith(G, 'b1');
    });

    it('GRP-8: lets a deputy see the bans but not lift one, and does not show them the approval switch or disbanding', async () => {
      openPanel('member', { ...manage, ...withRoles({ ...me_, role: 'deputy' }, minh) }); await flush(); await flush();
      await click('[data-group-row="manage"]');
      expect(root.querySelector('[data-ban-row="b1"]')).not.toBeNull();
      expect(root.querySelector('[data-unban]')).toBeNull();
      expect(root.querySelector('[data-join-approval]')).toBeNull();
      expect(root.querySelector('[data-disband]')).toBeNull();
    });

    it('GRP-8: turns the approval switch on and off through the server', async () => {
      const h = openPanel('leader', { ...manage, setJoinApproval: vi.fn(async () => ok(undefined)) }); await flush(); await flush();
      await click('[data-group-row="manage"]');
      const box = root.querySelector<HTMLInputElement>('[data-join-approval]')!;
      expect(box.checked).toBe(false);
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); await flush();
      expect(h.api.setJoinApproval).toHaveBeenCalledWith(G, true);
    });

    it('GRP-14: asks before disbanding, and goes to the list after yes', async () => {
      const h = openPanel('leader', { ...manage, disband: vi.fn(async () => ok(undefined)) }); await flush(); await flush();
      await click('[data-group-row="manage"]');
      await click('[data-disband]');
      expect(h.api.disband).not.toHaveBeenCalled();
      expect(text(dialog()!)).toContain('Giải tán nhóm này?');
      await click('[data-cancel-sure]');
      expect(dialog()).toBeNull();
      await click('[data-disband]');
      await click('[data-confirm-sure]');
      expect(h.api.disband).toHaveBeenCalledWith(G);
      expect(h.nav.path).toBe('/');
    });

    it('GRP-13: lets a leader who is alone leave, and says it ends the group', async () => {
      const h = openPanel('leader', withRoles({ ...me_, role: 'leader' })); await flush();
      await click('[data-group-row="leave"]');
      expect(text(dialog()!)).toContain('nhóm sẽ bị xóa');
      await click('[data-info-leave-yes]');
      expect(h.api.leaveGroup).toHaveBeenCalledWith(G);
    });

    it('UX-13: keeps a refusal inside the dialog, where it was asked', async () => {
      openPanel('leader', { removeMember: vi.fn(async () => fail('forbidden', 403)) }); await flush();
      await click('[data-group-row="members"]');
      await click('[data-manage="u-minh"]');
      await click('[data-remove]');
      await click('[data-confirm-sure]');
      expect(dialog()!.querySelector('[role="alert"], .err')).not.toBeNull();
    });
  });

  it('GRP-14, GRP-7: leaves after a question, and goes back to the list', async () => {
    const h = openPanel('member');
    await flush();
    await click('[data-group-row="leave"]');
    expect(h.api.leaveGroup).not.toHaveBeenCalled();
    await click('[data-info-leave-no]');
    expect(root.querySelector('[data-group-dialog]')).toBeNull();
    await click('[data-group-row="leave"]');
    await click('[data-info-leave-yes]');
    expect(h.api.leaveGroup).toHaveBeenCalledWith(G);
    expect(h.nav.path).toBe('/');
    expect(root.querySelector(`[data-chat="${G}"]`)).toBeNull();
  });

  it('GRP-4: tells the leader of a group with others in it to hand over first', async () => {
    openPanel('leader');
    await flush();
    await click('[data-group-row="leave"]');
    expect(root.querySelector('[data-info-leader-note]')).not.toBeNull();
    expect(root.querySelector('[data-info-leave-yes]')).toBeNull();
  });

  it('UX-4: says why when leaving is refused', async () => {
    openPanel('member', { leaveGroup: vi.fn(async () => fail('leader_must_hand_over', 409)) });
    await flush();
    await click('[data-group-row="leave"]');
    await click('[data-info-leave-yes]');
    expect(text(root)).toContain('Trưởng nhóm cần chuyển quyền');
  });
});

describe('chat: profile pictures', () => {
  it('MSG-53: shows the picture of the other person of a 1:1 conversation in the list and the header', async () => {
    start({ path: `/c/${C2}`, chats: [chat(C2, 'Minh', { peer: { id: 'u-minh', gomId: 'minh', displayName: 'Minh', avatar: 'av-minh' } })], history: { [C2]: [] } });
    await flush();
    expect(root.querySelector(`[data-chat="${C2}"] .av img`)!.getAttribute('src')).toBe('/api/avatars/av-minh?moving=1');
    expect(root.querySelector('.th-head .av img')!.getAttribute('src')).toBe('/api/avatars/av-minh?moving=1');
  });

  it("MED-13: shows a group member's picture beside their messages, from the group's member list", async () => {
    const groupMembers = vi.fn(async () => ok([{ id: 'u-minh', displayName: 'Minh', avatar: 'av-minh', isMe: false, isFriend: true, gomId: 'minh', request: 'none', role: 'member' }]));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Nhà', { kind: 'group', peer: null, memberCount: 2, lastSeq: 1 })], history: { [C1]: [msg(1, 'minh', 'chào')] }, api: { groupMembers } });
    await flush(); await flush();
    expect(groupMembers).toHaveBeenCalledWith(C1);
    expect(root.querySelector('[data-msg="id1"] .av img')!.getAttribute('src')).toBe('/api/avatars/av-minh?moving=1');
  });

  it('MED-13: asks for the plain still ones where the device asks for less motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-motion'), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      start({ path: `/c/${C2}`, chats: [chat(C2, 'Minh', { peer: { id: 'u-minh', gomId: 'minh', displayName: 'Minh', avatar: 'av-minh' } })], history: { [C2]: [] } });
      await flush();
      expect(root.querySelector(`[data-chat="${C2}"] .av img`)!.getAttribute('src')).toBe('/api/avatars/av-minh');
      expect(root.querySelector('.th-head .av img')!.getAttribute('src')).toBe('/api/avatars/av-minh');
    } finally { vi.unstubAllGlobals(); }
  });

  it('MSG-53: shows the initials when there is no picture', async () => {
    start({ path: `/c/${C2}`, chats: [chat(C2, 'Minh')], history: { [C2]: [] } });
    await flush();
    expect(root.querySelector(`[data-chat="${C2}"] .av img`)).toBeNull();
    expect(root.querySelector(`[data-chat="${C2}"] .av`)!.textContent).toBe('M');
  });
});

describe('chat: stickers', () => {
  beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });
  const sticker = (seq: number, from: 'mom' | 'minh', code: string): ChatMessage => ({ ...msg(seq, from, ''), sticker: code });
  const open = (extra: Record<string, unknown> = {}, messages: ChatMessage[] = [msg(1, 'minh', 'chào mẹ')], chats = [chat(C1, 'Minh', { lastSeq: messages.length }), chat(C2, 'Lan')]) =>
    start({ path: `/c/${C1}`, chats, history: { [C1]: messages }, api: extra });
  const echo = () => vi.fn(async (conversation: string, clientId: string, code: string, replyTo?: string) =>
    ok({ ...sticker(9, 'mom', code), conversationId: conversation, id: `s-${clientId}`, clientId, ...(replyTo ? { reply: { id: replyTo, sender: null, snippet: null } } : {}) }));
  const panel = () => root.querySelector('[data-sticker-panel]');
  const toggle = async () => { root.querySelector<HTMLButtonElement>('[data-picker-toggle]')!.click(); await flush(); };
  const pack = async (index: number) => { root.querySelector<HTMLButtonElement>(`[data-sticker-pack="${index}"]`)!.click(); await flush(); };
  const shown = () => [...root.querySelectorAll('[data-shown-stickers] [data-send-sticker]')].map((b) => b.getAttribute('data-send-sticker'));
  const tap = async (code: string, where = '[data-shown-stickers]') => { root.querySelector<HTMLButtonElement>(`${where} [data-send-sticker="${code}"]`)!.click(); await flush(); await flush(); };

  it('MED-24: opens a panel of sticker packs from the smiley, on the first pack, with the credit, and closes it again', async () => {
    open();
    await flush();
    expect(panel()).toBeNull();
    await toggle();
    expect(root.querySelector('[data-picker-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    const buttons = [...panel()!.querySelectorAll('[data-sticker-pack]')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(STICKER_PACKS.map((p) => vietnamese.emojiGroups[p.key]));
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(shown()).toEqual(STICKER_PACKS[0]!.codes);
    expect(text(panel()!)).toContain('Mặt cười');
    expect(root.querySelector('[data-send-sticker="1f602"]')!.getAttribute('aria-label')).toBe('Gửi nhãn dán 😂');
    expect(root.querySelector<HTMLImageElement>('[data-send-sticker="1f602"] img')!.getAttribute('src')).toBe('/stickers/1f602.svg');
    expect(text(panel()!)).toContain('Noto Emoji của Google, giấy phép Apache 2.0; cờ các nước thuộc phạm vi công cộng.');
    await toggle();
    expect(panel()).toBeNull();
  });

  it("MED-24: shows the owner's packs after Gom's own, named as the owner named them, and sends one of theirs", async () => {
    const mine = 'c-0f8fad5bd9cb469fa16570867728950e';
    const stickerPacks = vi.fn(async () => ok([
      { id: 'p1', name: 'Mèo nhà', standard: false, mine: true, saved: false, hidden: false, maker: 'Mẹ', stickers: [{ id: '0f8fad5bd9cb469fa16570867728950e', code: mine }] },
      { id: 'p2', name: 'Trống', standard: false, mine: true, saved: false, hidden: false, maker: 'Mẹ', stickers: [] },   // an empty pack has nothing to show
    ]));
    const sendSticker = echo();
    open({ stickerPacks, sendSticker });
    await flush();
    await toggle();
    await flush();
    const buttons = [...panel()!.querySelectorAll('[data-sticker-pack]')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Mèo nhà', ...STICKER_PACKS.map((p) => vietnamese.emojiGroups[p.key])]);   // yours before Gom's
    await pack(0);
    expect(shown()).toEqual([mine]);
    expect(root.querySelector<HTMLImageElement>(`[data-send-sticker="${mine}"] img`)!.getAttribute('src')).toBe('/api/stickers/0f8fad5bd9cb469fa16570867728950e');
    await tap(mine);
    expect(sendSticker).toHaveBeenCalledWith(C1, expect.any(String), mine, undefined);
    expect(root.querySelector<HTMLImageElement>(`.msgs img.stk[data-sticker="${mine}"]`)!.getAttribute('src')).toBe('/api/stickers/0f8fad5bd9cb469fa16570867728950e');
    await toggle(); await toggle();
    expect(stickerPacks).toHaveBeenCalledTimes(2);   // asked for each time the panel opens (a pack may have been saved since)
  });

  it('MED-16: leaves out a standard pack the person hid', async () => {
    const mine = 'c-0f8fad5bd9cb469fa16570867728950e';
    const stickerPacks = vi.fn(async () => ok([
      { id: 'p1', name: 'Mèo nhà', standard: false, mine: true, saved: false, hidden: false, maker: 'Mẹ', stickers: [{ id: '0f8fad5bd9cb469fa16570867728950e', code: mine }] },
      { id: 'p3', name: 'Nhà mình', standard: true, mine: false, saved: false, hidden: true, maker: null, stickers: [{ id: '1f8fad5bd9cb469fa16570867728950e', code: 'c-1f8fad5bd9cb469fa16570867728950e' }] },
    ]));
    open({ stickerPacks });
    await flush();
    await toggle(); await flush();
    const names = [...panel()!.querySelectorAll('[data-sticker-pack]')].map((b) => b.getAttribute('aria-label'));
    expect(names).toContain('Mèo nhà');
    expect(names).not.toContain('Nhà mình');
  });

  describe('packs made by people', () => {
    const own = 'c-0f8fad5bd9cb469fa16570867728950e';
    const found = (over: Record<string, unknown> = {}) => ({ id: 'p1', name: 'Mèo nhà', standard: false, maker: 'Mẹ', mine: false, saved: false, stickers: [{ id: '0f8fad5bd9cb469fa16570867728950e', code: own }, { id: '1f8fad5bd9cb469fa16570867728950e', code: 'c-1f8fad5bd9cb469fa16570867728950e' }], ...over });
    const listed = (over: Record<string, unknown> = {}) => ({ id: 'p1', name: 'Mèo nhà', standard: false, mine: false, saved: true, hidden: false, maker: 'Mẹ', stickers: [{ id: '0f8fad5bd9cb469fa16570867728950e', code: own }], ...over });
    const sheet = () => root.querySelector<HTMLElement>('[data-pack-sheet]');

    it('MED-16: opens the pack of a sticker someone sent, with its name, maker and stickers, and saves it', async () => {
      const packOfSticker = vi.fn(async () => ok(found()));
      const saveStickerPack = vi.fn(async () => ok(undefined));
      start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 }), chat(C2, 'Lan')], history: { [C1]: [msg(1, 'minh', 'chào'), sticker(2, 'mom', own)] }, api: { packOfSticker, saveStickerPack } });
      await flush();
      root.querySelector<HTMLButtonElement>('[data-open-pack]')!.click();
      await flush(); await flush();
      expect(packOfSticker).toHaveBeenCalledWith('0f8fad5bd9cb469fa16570867728950e', expect.any(String));
      expect(text(sheet()!)).toContain('Mèo nhà');
      expect(text(root.querySelector('[data-pack-by]')!)).toBe('Của Mẹ · 2 nhãn dán');
      expect(sheet()!.querySelectorAll('[data-pack-stickers] [data-send-sticker]')).toHaveLength(2);
      expect(root.querySelector<HTMLButtonElement>('[data-send-sticker="' + own + '"]')!.disabled).toBe(true);   // not in the picker yet
      root.querySelector<HTMLButtonElement>('[data-pack-save]')!.click();
      await flush();
      expect(saveStickerPack).toHaveBeenCalledWith('p1', '0f8fad5bd9cb469fa16570867728950e', expect.any(String));
      expect(text(root.querySelector('[data-pack-save]')!)).toBe('Bỏ lưu');
      expect(text(sheet()!)).toContain('Đã lưu. Bộ này nằm trong bảng nhãn dán của bạn.');
    });

    it('MED-16: offers "Sửa bộ này" for your own pack, and nothing to save', async () => {
      start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 }), chat(C2, 'Lan')], history: { [C1]: [msg(1, 'minh', 'chào'), sticker(2, 'mom', own)] }, api: { packOfSticker: vi.fn(async () => ok(found({ mine: true }))) } });
      await flush();
      root.querySelector<HTMLButtonElement>('[data-open-pack]')!.click();
      await flush(); await flush();
      expect(root.querySelector('[data-pack-save]')).toBeNull();
      expect(text(root.querySelector('[data-pack-edit]')!)).toBe('Sửa bộ này');
      expect(text(root.querySelector('[data-pack-by]')!)).toBe('Của bạn · 2 nhãn dán');
    });

    it('MED-16: says the pack is gone when the server finds nothing, and shows where a removed sticker was', async () => {
      start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 }), chat(C2, 'Lan')], history: { [C1]: [msg(1, 'minh', 'chào'), sticker(2, 'mom', own)] }, api: { packOfSticker: vi.fn(async () => fail('server', 404)) } });
      await flush();
      root.querySelector<HTMLButtonElement>('[data-open-pack]')!.click();
      await flush(); await flush();
      expect(root.querySelector('[data-pack-gone]')).not.toBeNull();
      root.querySelector<HTMLButtonElement>('[data-pack-close]')!.click();
      await flush();
      root.querySelector('.msgs img.stk')!.dispatchEvent(new Event('error'));   // the picture is not there
      await flush();
      expect(text(root.querySelector('[data-sticker-gone]')!)).toBe('Nhãn dán đã bị gỡ');
    });

    it('MED-16: lets the saved pack go from the panel after a moment, which "Hoàn tác" cancels, and hides a standard one the same way', async () => {
      const unsaveStickerPack = vi.fn(async () => ok(undefined));
      const hideStickerPack = vi.fn(async () => ok(undefined));
      const standard = listed({ id: 'p9', name: 'Nhà mình', standard: true, saved: false, maker: null });
      const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], history: { [C1]: [msg(1, 'minh', 'chào')] }, api: { stickerPacks: vi.fn(async () => ok([listed(), standard])), unsaveStickerPack, hideStickerPack } });
      await flush();
      await toggle(); await flush();
      expect(text(root.querySelector('.pack-title')!)).toContain('Bỏ lưu');
      root.querySelector<HTMLButtonElement>('[data-pack-unsave]')!.click();
      await flush();
      expect(text(root.querySelector('[data-pack-taken]')!)).toContain('Đã bỏ lưu bộ “Mèo nhà”');
      expect(unsaveStickerPack).not.toHaveBeenCalled();
      root.querySelector<HTMLButtonElement>('[data-pack-undo]')!.click();
      await flush();
      h.timers.forEach((t) => { if (t.live) t.fn(); });
      await flush();
      expect(unsaveStickerPack).not.toHaveBeenCalled();   // undone
      root.querySelector<HTMLButtonElement>('[data-pack-unsave]')!.click();
      await flush();
      h.timers.forEach((t) => { if (t.live && t.ms >= 5000) t.fn(); });
      await flush();
      expect(unsaveStickerPack).toHaveBeenCalledWith('p1');
      await pack(0);   // the standard one is now the first of yours
      expect(root.querySelector('[data-pack-hide]')).not.toBeNull();
      root.querySelector<HTMLButtonElement>('[data-pack-hide]')!.click();
      await flush();
      await toggle();   // closing the panel does what was asked at once
      expect(hideStickerPack).toHaveBeenCalledWith('p9');
    });
  });

  it('MED-11: sends a sticker at once with a tap, shows it as a picture while it goes, and keeps the panel open', async () => {
    let finish: (r: unknown) => void = () => undefined;
    const sendSticker = vi.fn((_c: string, clientId: string, code: string) => new Promise((resolve) => { finish = () => resolve(ok({ ...sticker(2, 'mom', code), clientId })); }));
    open({ sendSticker });
    await flush();
    await toggle();
    await tap('1f602');
    expect(sendSticker).toHaveBeenCalledWith(C1, 'new-1', '1f602', undefined);
    const pending = root.querySelector('[data-msg="new-1"]')!;
    expect(pending.getAttribute('data-state')).toBe('sending');
    expect(pending.classList.contains('sticker')).toBe(true);
    expect(pending.querySelector<HTMLImageElement>('img.stk')!.getAttribute('src')).toBe('/stickers/1f602.svg');
    expect(panel()).not.toBeNull();
    finish(undefined);
    await flush();
    expect(root.querySelector('[data-msg="id2"] img.stk')).not.toBeNull();
  });

  it('MED-24: puts the stickers sent last at the top of the panel, newest first, on this device', async () => {
    open({ sendSticker: echo() });
    await flush();
    await toggle();
    expect(root.querySelector('[data-sticker-pack="-1"]')).toBeNull();
    await tap('1f602');
    expect(shown()).toEqual(STICKER_PACKS[0]!.codes);   // stays on the pack being chosen from
    await pack(STICKER_PACKS.findIndex((p) => p.codes.includes('2764')));
    await tap('2764');
    await pack(0);
    await tap('1f602');
    await pack(-1);
    expect(shown()).toEqual(['1f602', '2764']);
    expect(text(panel()!)).toContain('Gần đây');
    // Opened again, it starts there.
    await toggle(); await toggle();
    expect(root.querySelector('[data-sticker-pack="-1"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('MED-24: shows one pack at a time, each with its own stickers, and every sticker is in one pack', async () => {
    open();
    await flush();
    await toggle();
    for (const [i, p] of STICKER_PACKS.entries()) {
      await pack(i);
      expect(shown(), p.key).toEqual(p.codes);
      expect(text(panel()!.querySelector('h3')!)).toBe(vietnamese.emojiGroups[p.key]);
    }
    expect(STICKER_PACKS.flatMap((p) => p.codes)).toEqual(STICKERS);
  });

  it('MED-24: closes the panel when the message field is used, or on Escape', async () => {
    open();
    await flush();
    await toggle();
    root.querySelector<HTMLTextAreaElement>('.composer textarea')!.dispatchEvent(new FocusEvent('focus'));
    await flush();
    expect(panel()).toBeNull();
    await toggle();
    panel()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(panel()).toBeNull();
  });

  it('MED-11: shows a sticker it received as a picture without a bubble, with no copy or edit in its menu', async () => {
    open({}, [sticker(1, 'mom', '1f44d')]);
    await flush();
    const row = root.querySelector('[data-msg="id1"]')!;
    expect(row.classList.contains('sticker')).toBe(true);
    expect(row.querySelector('img.stk')!.getAttribute('alt')).toBe('Nhãn dán 👍');
    expect(row.querySelector('.txt')).toBeNull();
    row.querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    expect(root.querySelector('[data-copy]')).toBeNull();
    expect(root.querySelector('[data-edit]')).toBeNull();
    expect(root.querySelector('[data-forward]')).not.toBeNull();
    expect(root.querySelector('[data-recall]')).not.toBeNull();
  });

  it('MED-11: answers a sticker: the bar and the quote say "Nhãn dán", and a sticker can be the answer', async () => {
    const sendSticker = echo();
    open({ sendSticker }, [sticker(1, 'minh', '1f382'), { ...msg(2, 'mom', 'cảm ơn'), reply: { id: 'id1', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: '', sticker: '1f382' } }]);
    await flush();
    const quote = root.querySelector('[data-msg="id2"] [data-quote]')!;
    expect(text(quote)).toContain('Nhãn dán');
    expect(quote.querySelector('img')!.getAttribute('src')).toBe('/stickers/1f382.svg');

    root.querySelector<HTMLButtonElement>('[data-msg="id1"] [data-quick-reply]')!.click();
    await flush();
    expect(text(root.querySelector('[data-replybar]')!)).toContain('Nhãn dán');
    await toggle();
    await pack(1);   // 👍 is among the gestures
    await tap('1f44d');
    expect(sendSticker).toHaveBeenCalledWith(C1, 'new-1', '1f44d', 'id1');
    expect(root.querySelector('[data-replybar]')).toBeNull();
  });

  it('MSG-53: says "Đã gửi một nhãn dán" in the list for a sticker', async () => {
    const last = sticker(1, 'minh', '1f602');
    start({ chats: [withLast(last, { lastMessage: { seq: 1, body: '', createdAt: last.createdAt, sender: last.sender, sticker: '1f602' } })] });
    await flush();
    expect(text(root.querySelector(`[data-chat="${C1}"] .pv`)!)).toBe('Đã gửi một nhãn dán');
  });

  it('MSG-53: says so in the list too for a sticker that arrives live', async () => {
    const h = start({ chats: [withLast(msg(1, 'minh'))] });
    await flush();
    h.handlers().event(C1, created(sticker(2, 'minh', '1f44b')));
    await flush();
    expect(text(root.querySelector(`[data-chat="${C1}"] .pv`)!)).toBe('Đã gửi một nhãn dán');
  });

  it('MED-11: passes a sticker on as a sticker', async () => {
    const sendSticker = echo();
    const send = vi.fn();
    open({ sendSticker, send }, [sticker(1, 'minh', '1f389')]);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('button[data-forward]')!.click(); await flush();
    expect(root.querySelector('[data-forward-panel] img.fw-stk')!.getAttribute('src')).toBe('/stickers/1f389.svg');
    const box = root.querySelector<HTMLInputElement>(`[data-forward-pick="${C2}"]`)!;
    box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    root.querySelector<HTMLButtonElement>('[data-forward-send]')!.click();
    await flush(); await flush();
    expect(sendSticker).toHaveBeenCalledWith(C2, expect.any(String), '1f389', undefined);
    expect(send).not.toHaveBeenCalled();
  });

  it('DLV-9: keeps a sticker that could not go in the outbox, and sends it as a sticker after a reload', async () => {
    const h = open({ sendSticker: vi.fn(async () => fail('network', 0)) });
    await flush();
    await toggle();
    await tap('1f62d');
    expect(h.outbox.items).toEqual([{ conversation: C1, clientId: 'new-1', body: '', createdAt: NOW.toISOString(), sticker: '1f62d' }]);

    const again = vi.fn(async (_c: string, clientId: string, code: string) => ok({ ...sticker(2, 'mom', code), clientId }));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], outbox: h.outbox.items, api: { sendSticker: again } });
    await flush(); await flush();
    expect(again).toHaveBeenCalledWith(C1, 'new-1', '1f62d', undefined);
  });

  it('MSG-11: offers no stickers while a message is being edited', async () => {
    open({}, [msg(1, 'mom', 'sửa tôi')]);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click(); await flush();
    expect(root.querySelector('[data-picker-toggle]')).toBeNull();
  });
});

describe('chat: emoji', () => {
  beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });
  const open = (messages: ChatMessage[] = [msg(1, 'minh', 'chào mẹ')], extra: Record<string, unknown> = {}) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: messages.length })], history: { [C1]: messages }, api: extra });
  const field = () => root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
  const toggle = async () => { root.querySelector<HTMLButtonElement>('[data-picker-toggle]')!.click(); await flush(); };
  const tab = async (name: 'emoji' | 'stickers') => { root.querySelector<HTMLButtonElement>(`[data-tab="${name}"]`)!.click(); await flush(); };

  it('MED-24: opens on the sticker tab the first time, and on the tab used last after that', async () => {
    open();
    await flush();
    await toggle();
    expect(root.querySelector('[data-tab="stickers"]')!.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[data-sticker-panel]')).not.toBeNull();
    await tab('emoji');
    expect(root.querySelector('[data-emoji-panel]')).not.toBeNull();
    expect(root.querySelector('[data-sticker-panel]')).toBeNull();
    await toggle();
    await toggle();
    expect(root.querySelector('[data-tab="emoji"]')!.getAttribute('aria-selected')).toBe('true');
  });

  it('MED-24: puts an emoji where the cursor was, keeps the panel open, and sends it with the words', async () => {
    const send = vi.fn(async (_c: string, clientId: string, body: string) => ok({ ...msg(2, 'mom', body), clientId }));
    open(undefined, { send });
    await flush();
    compose('ab');
    field().setSelectionRange(1, 1);
    await toggle();
    await tab('emoji');
    root.querySelector<HTMLButtonElement>('[data-emoji="😀"]')!.click();
    await flush();
    expect(field().value).toBe('a😀b');
    root.querySelector<HTMLButtonElement>('[data-emoji="😂"]')!.click();
    await flush();
    expect(field().value).toBe('a😀😂b');
    expect(root.querySelector('[data-emoji-panel]')).not.toBeNull();
    submitForm();
    await flush();
    expect(send).toHaveBeenCalledWith(C1, 'new-1', 'a😀😂b', undefined);
  });

  it('MED-24: shows one group at a time, and the ones used lately once there are some', async () => {
    open();
    await flush();
    await toggle();
    await tab('emoji');
    expect(root.querySelector('[data-emoji-group="-1"]')).toBeNull();
    expect(text(root.querySelector('[data-emoji-panel] h3')!)).toBe('Mặt cười');
    root.querySelector<HTMLButtonElement>('[data-emoji-group="8"]')!.click();
    await flush();
    expect(root.querySelector('[data-emoji-group="8"]')!.getAttribute('aria-label')).toBe('Cờ');
    expect(root.querySelector('[data-emoji="🇻🇳"]')).not.toBeNull();
    expect(root.querySelector('[data-emoji="😀"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-emoji="🇻🇳"]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-emoji-group="-1"]')!.click();
    await flush();
    expect([...root.querySelectorAll('[data-emoji-panel] .e-grid [data-emoji]')].map((b) => b.getAttribute('data-emoji'))).toEqual(['🇻🇳']);
  });

  it('MED-12: draws a message of one to three emoji large without a bubble, and anything more as usual', async () => {
    open([msg(1, 'minh', '😂'), msg(2, 'minh', '❤️ ❤️ ❤️'), msg(3, 'minh', '😂😂😂😂'), msg(4, 'minh', 'ha 😂'), msg(5, 'minh', '123'),
      { ...msg(6, 'minh', '👍'), reply: { id: 'id1', sender: { id: 'u-minh', displayName: 'Minh' }, snippet: '😂' } }]);
    await flush();
    const jumbo = (id: string) => root.querySelector(`[data-msg="${id}"]`)!.classList.contains('jumbo');
    expect([1, 2, 3, 4, 5, 6].map((n) => jumbo(`id${n}`))).toEqual([true, true, false, false, false, false]);
  });
});

describe('chat: someone who deleted their account', () => {
  const gone = chat(C1, 'Tài khoản đã xóa', { peer: { id: 'u-gone', gomId: 'lan', displayName: 'Tài khoản đã xóa', deleted: true }, lastSeq: 1 });

  it('ACC-13: keeps the conversation to read, with a note where the composer was', async () => {
    start({ path: `/c/${C1}`, chats: [gone], history: { [C1]: [msg(1, 'minh', 'tin cũ')] } });
    await flush();
    expect(root.querySelector('[data-msg="id1"]')).not.toBeNull();
    expect(root.querySelector('form.composer')).toBeNull();
    expect(text(root.querySelector('[data-peer-deleted]')!)).toContain('Tài khoản này đã bị xóa');
    expect(text(root.querySelector('.th-title small')!)).toBe('Tài khoản đã bị xóa');
  });

  it('ACC-13: has a card that says so and offers nothing', async () => {
    start({ path: `/c/${C1}`, chats: [gone], history: { [C1]: [] },
      api: { person: vi.fn(async () => ok({ id: 'u-gone', displayName: 'Tài khoản đã xóa', gomId: null, friend: 'none', commonGroups: [], deleted: true })) } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-peer-card]')!.click();
    await flush(); await flush();
    const card = root.querySelector('[data-person-card]')!;
    expect(card.querySelector('[data-card-deleted]')).not.toBeNull();
    expect(card.querySelector('.pcard-actions')).toBeNull();
  });

  it('ACC-13: still has the composer for everyone else', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [] } });
    await flush();
    expect(root.querySelector('form.composer')).not.toBeNull();
    expect(root.querySelector('[data-peer-deleted]')).toBeNull();
  });
});

describe('the menu of a conversation in the list', () => {
  const C3 = '33333333-3333-4333-8333-333333333333';
  const openMenu = async (id: string) => { root.querySelector<HTMLButtonElement>(`[data-row-menu="${id}"]`)!.click(); await flush(); };
  const menuEl = () => root.querySelector<HTMLElement>('[data-conversation-menu]');
  const item = (attr: string) => menuEl()!.querySelector<HTMLElement>(`[data-${attr}]`);

  it('MSG-59: every row has a button that opens a menu named after the conversation, focused on its first item, and Escape closes it back to the button', async () => {
    start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan')] });
    await flush();
    expect(root.querySelectorAll('[data-row-menu]')).toHaveLength(2);
    await openMenu(C2);
    expect(menuEl()!.getAttribute('aria-label')).toBe('Tùy chọn cho Lan');
    expect(root.querySelector(`[data-row-menu="${C2}"]`)!.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(menuEl()!.querySelector('[role="menuitem"]'));
    menuEl()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(menuEl()).toBeNull();
    expect(document.activeElement).toBe(root.querySelector(`[data-row-menu="${C2}"]`));
  });

  it('FRD-9: a one-to-one chat\'s menu offers Chặn, which asks first in the person\'s card, and a group\'s offers neither', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C3, 'Nhà', { kind: 'group', peer: null, memberCount: 3 })],
      api: { person: vi.fn(async () => ok({ id: 'u-minh', displayName: 'Minh', gomId: 'minh', friend: 'friends', commonGroups: [] })) } });
    await flush();
    await openMenu(C1);
    expect(item('block-chat')).not.toBeNull();
    expect(item('leave-chat')).toBeNull();
    item('block-chat')!.click();
    await flush();
    await flush();
    expect(menuEl()).toBeNull();
    expect(text(root.querySelector('[data-person-card]')!)).toContain('Chặn Minh?');
    expect(h.api.block).not.toHaveBeenCalled();
    root.querySelector<HTMLDialogElement>('[data-person-card]')!.dispatchEvent(new Event('close'));
    await flush();
    await openMenu(C3);
    expect(item('block-chat')).toBeNull();
    expect(item('leave-chat')).not.toBeNull();
  });

  it('GRP-7: leaving a group asks inside the menu first, then leaves; "Ở lại" leaves nothing', async () => {
    const h = start({ chats: [chat(C3, 'Nhà', { kind: 'group', peer: null, memberCount: 3, role: 'member' })] });
    await flush();
    await openMenu(C3);
    item('leave-chat')!.click();
    await flush();
    expect(menuEl()!.querySelector('[data-confirm-leave]')).not.toBeNull();
    expect(h.api.leaveGroup).not.toHaveBeenCalled();
    menuEl()!.querySelector<HTMLButtonElement>('[data-cancel-leave]')!.click();
    await flush();
    expect(menuEl()).toBeNull();
    await openMenu(C3);
    item('leave-chat')!.click();
    await flush();
    menuEl()!.querySelector<HTMLButtonElement>('[data-confirm-leave]')!.click();
    await flush();
    expect(h.api.leaveGroup).toHaveBeenCalledWith(C3);
  });

  it('GRP-4: tells a leader with others to hand over first: nothing to confirm, nothing sent', async () => {
    const h = start({ chats: [chat(C3, 'Nhà', { kind: 'group', peer: null, memberCount: 3, role: 'leader' })] });
    await flush();
    await openMenu(C3);
    item('leave-chat')!.click();
    await flush();
    expect(text(menuEl()!.querySelector('[data-leave-note]')!)).toContain('Chuyển quyền');
    expect(menuEl()!.querySelector('[data-confirm-leave]')).toBeNull();
    expect(h.api.leaveGroup).not.toHaveBeenCalled();
  });

  it('GRP-16: the announcement channel\'s menu has neither Chặn nor Rời nhóm', async () => {
    start({ chats: [chat(C3, 'Thông báo', { kind: 'announce', peer: null })] });
    await flush();
    await openMenu(C3);
    expect(item('block-chat')).toBeNull();
    expect(item('leave-chat')).toBeNull();
  });

  it('MSG-59: draws no Close button on a sheet (a tap on the dimmed area closes it), but keeps one for a keyboard', async () => {
    start({ chats: [chat(C1, 'Minh')] });
    await flush();
    await openMenu(C1);
    expect(item('close-row-menu')).not.toBeNull();
    expect(item('close-row-menu')!.classList.contains('close-menu')).toBe(true);
  });

  it('MSG-59: right-click on a row opens the same menu instead of the browser\'s', async () => {
    start({ chats: [chat(C1, 'Minh')] });
    await flush();
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60 });
    rows()[0]!.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(menuEl()).not.toBeNull();
  });

  it('CAL-34: has a call ask for what it missed when the socket comes back', async () => {
    const calls = { ready: vi.fn(() => true), start: vi.fn(async () => undefined), frame: vi.fn(), busy: vi.fn(() => false), leaving: vi.fn(), video: vi.fn(() => false), hidden: vi.fn(), turned: vi.fn(), resync: vi.fn() };
    const h = start({ chats: [chat(C1, 'Minh')], calls });
    await flush();
    calls.resync.mockClear();
    h.handlers().state(false);
    expect(calls.resync).not.toHaveBeenCalled();
    h.handlers().state(true);
    expect(calls.resync).toHaveBeenCalledTimes(1);
  });

  it('MSG-59: a friend\'s menu offers "Gọi" where calls are taken, starting it without opening the chat; a group\'s does not', async () => {
    const calls = { ready: vi.fn(() => true), start: vi.fn(async () => undefined), frame: vi.fn(), busy: vi.fn(() => false), leaving: vi.fn(), video: vi.fn(() => false), hidden: vi.fn(), turned: vi.fn(), resync: vi.fn() };
    start({ chats: [chat(C1, 'Minh'), chat(C3, 'Nhà', { kind: 'group', peer: null, memberCount: 3 })], calls });
    await flush();
    await openMenu(C3);
    expect(item('call-chat')).toBeNull();
    menuEl()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    await openMenu(C1);
    item('call-chat')!.click();
    expect(calls.start).toHaveBeenCalledWith(C1, { name: 'Minh', avatar: undefined }, false);
  });

  it('MSG-47: pins and unpins, then shows the list as the server now has it, with a pin mark', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan')] });
    await flush();
    h.api.conversations.mockImplementation(async () => ok([chat(C2, 'Lan', { pinned: true }), chat(C1, 'Minh')]));
    await openMenu(C2);
    item('pin-chat')!.click();
    await flush();
    expect(h.api.setPinned).toHaveBeenCalledWith(C2, true);
    expect(menuEl()).toBeNull();
    expect(root.querySelector('[data-cards] [data-chat="' + C2 + '"]')).not.toBeNull();   // a pinned chat is a card at the top
    expect(root.querySelector('.rows [data-chat="' + C2 + '"]')).toBeNull();
    await openMenu(C2);
    item('unpin-chat')!.click();
    await flush();
    expect(h.api.setPinned).toHaveBeenLastCalledWith(C2, false);
  });

  it('MSG-52: shows the pinned chats as cards in the colour they carry: your own, else the shared one, else none (the page\'s)', async () => {
    start({ chats: [
      chat(C1, 'Minh', { pinned: true, palette: 'troi' }), chat(C2, 'Lan', { pinned: true, palette: 'troi', myPalette: 'nghe' }),
      chat(C3, 'Hoa', { pinned: true }), chat('d4444444-4444-4444-8444-444444444444', 'Mai'),
    ] });
    await flush();
    const cards = [...root.querySelectorAll<HTMLElement>('[data-cards] [data-card]')];
    expect(cards.map((c) => c.getAttribute('data-chat'))).toEqual([C1, C2, C3]);
    expect(cards.map((c) => c.getAttribute('data-palette'))).toEqual(['troi', 'nghe', null]);
    expect(root.querySelectorAll('.rows [data-chat]')).toHaveLength(1);   // the one that is not pinned is a row
  });

  describe('dragging a card', () => {
    const three = () => start({ chats: [chat(C1, 'Minh', { pinned: true }), chat(C2, 'Lan', { pinned: true }), chat(C3, 'Hoa', { pinned: true })] });
    const cellOf = (id: string) => root.querySelector(`[data-cards] [data-chat="${id}"]`)!.closest<HTMLElement>('.hcard-cell')!;
    /** Gives the three cards a row of boxes 100 wide, so a pointer position says which card it is over. */
    const lay = () => [C1, C2, C3].forEach((id, i) => { cellOf(id).getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 100, top: 0, bottom: 100, width: 100, height: 100, x: i * 100, y: 0, toJSON: () => ({}) }) as DOMRect; });
    const fire = (el: Element, type: string, x: number, y = 50, pointerType = 'mouse') => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerType, pointerId: 1, button: 0, clientX: x, clientY: y }));

    it('MSG-52: a mouse takes a card and drops it on another: the dragged one takes that place, saved in the new order', async () => {
      const h = three(); await flush(); lay();
      const card = root.querySelector(`[data-chat="${C1}"]`)!;
      fire(card, 'pointerdown', 50);
      fire(card, 'pointermove', 80);
      expect(cellOf(C1).classList.contains('lifted')).toBe(true);
      fire(card, 'pointermove', 250);
      expect(cellOf(C3).classList.contains('drop')).toBe(true);
      expect(cellOf(C1).style.translate).not.toBe('');
      fire(card, 'pointerup', 250); await flush();
      expect(h.api.orderPins).toHaveBeenCalledWith([C2, C3, C1]);
      expect(cellOf(C1).classList.contains('lifted')).toBe(false);
    });

    it('MSG-52: a small move is still a tap: nothing is lifted or saved, and a drop does not open the chat', async () => {
      const h = three(); await flush(); lay();
      const card = root.querySelector(`[data-chat="${C1}"]`)!;
      fire(card, 'pointerdown', 50); fire(card, 'pointermove', 52); fire(card, 'pointerup', 52); await flush();
      expect(h.api.orderPins).not.toHaveBeenCalled();
      expect(cellOf(C1).classList.contains('lifted')).toBe(false);
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      fire(card, 'pointerdown', 50); fire(card, 'pointermove', 150); fire(card, 'pointerup', 150);
      card.dispatchEvent(click);
      expect(h.nav.push).not.toHaveBeenCalled();   // the drop's click did not open the chat
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(h.nav.push).toHaveBeenCalledTimes(1);   // the next, real tap does
    });

    it('MSG-52: dropping on nothing changes nothing', async () => {
      const h = three(); await flush(); lay();
      const card = root.querySelector(`[data-chat="${C2}"]`)!;
      fire(card, 'pointerdown', 150); fire(card, 'pointermove', 150, 400); fire(card, 'pointerup', 150, 400); await flush();
      expect(h.api.orderPins).not.toHaveBeenCalled();
    });

    it('MSG-52: a finger that moves at once is scrolling; one that waits a moment lifts the card, then drags it; one that waits longer without moving opens the menu', async () => {
      const h = three(); await flush(); lay();
      const card = root.querySelector(`[data-chat="${C1}"]`)!;
      const due = (ms: number) => h.timers.filter((t) => t.live && t.ms === ms).forEach((t) => t.fn());
      fire(card, 'pointerdown', 50, 50, 'touch'); fire(card, 'pointermove', 150, 50, 'touch');
      due(250);
      expect(cellOf(C1).classList.contains('lifted')).toBe(false);   // it had moved before the lift: scrolling
      fire(card, 'pointerup', 150, 50, 'touch');
      fire(card, 'pointerdown', 50, 50, 'touch');
      due(250);
      expect(cellOf(C1).classList.contains('lifted')).toBe(true);
      fire(card, 'pointermove', 150, 50, 'touch'); fire(card, 'pointerup', 150, 50, 'touch'); await flush();
      expect(h.api.orderPins).toHaveBeenCalledWith([C2, C1, C3]);
      due(500);
      expect(root.querySelector('[data-conversation-menu]')).toBeNull();   // the hold did not also open the menu
      fire(card, 'pointerdown', 50, 50, 'touch');
      due(500); await flush();
      expect(root.querySelector('[data-conversation-menu]')).not.toBeNull();
    });

    it('MSG-52: a single pinned card has nothing to be dragged past', async () => {
      const h = start({ chats: [chat(C1, 'Minh', { pinned: true })] }); await flush();
      const card = root.querySelector(`[data-chat="${C1}"]`)!;
      fire(card, 'pointerdown', 50); fire(card, 'pointermove', 150);
      expect(cellOf(C1).classList.contains('lifted')).toBe(false);
      expect(h.api.orderPins).not.toHaveBeenCalled();
    });
  });

  it('MSG-51: says "Nội dung đã ẩn" on a card and a row whose words you hid, and turns that on and off from the menu', async () => {
    const h = start({ chats: [chat(C1, 'Minh', { pinned: true, wordsHidden: true }), chat(C2, 'Lan')] });
    await flush();
    expect(text(root.querySelector('[data-card] .pv')!)).toBe('Nội dung đã ẩn');
    await openMenu(C2);
    expect(text(item('words-chat')!)).toBe('Ẩn nội dung');
    item('words-chat')!.click();
    await flush();
    expect(h.api.setWordsHidden).toHaveBeenCalledWith(C2, true);
    await openMenu(C1);
    expect(text(item('words-chat')!)).toBe('Hiện nội dung');
  });

  it('MSG-52: moves a pinned chat one place earlier or later from its menu, as dragging a card would', async () => {
    const h = start({ chats: [chat(C1, 'Minh', { pinned: true }), chat(C2, 'Lan', { pinned: true }), chat(C3, 'Hoa', { pinned: true })] });
    await flush();
    await openMenu(C1);
    expect(item('move-earlier')).toBeNull();
    item('move-later')!.click();
    await flush();
    expect(h.api.orderPins).toHaveBeenCalledWith([C2, C1, C3]);
    await openMenu(C3);
    expect(item('move-later')).toBeNull();
    item('move-earlier')!.click();
    await flush();
    expect(h.api.orderPins).toHaveBeenLastCalledWith([C1, C3, C2]);
  });

  it('SET-7: opens the colour and background sheet from the menu on "Chỉ mình tôi", saves for you alone, and can follow the shared one', async () => {
    const h = start({ chats: [chat(C1, 'Minh', { palette: 'troi', myPalette: 'man' })] });
    await flush();
    await openMenu(C1);
    item('look-chat')!.click();
    await flush();
    const panel = root.querySelector<HTMLElement>('[data-look-panel]')!;
    expect(panel.querySelector<HTMLInputElement>('input[name="look-scope"][value="me"]')!.checked).toBe(true);
    expect(panel.querySelector<HTMLInputElement>('[data-look-colours] input[value="man"]')!.checked).toBe(true);
    expect(text(panel.querySelector('[data-look-colours]')!)).toContain('Theo chung');
    const follow = panel.querySelector<HTMLInputElement>('[data-look-colours] input[value=""]')!;
    follow.checked = true; follow.dispatchEvent(new Event('change'));
    panel.querySelector<HTMLButtonElement>('[data-look-save]')!.click();
    await flush();
    expect(h.api.setMyLook).toHaveBeenCalledWith(C1, null, null);
    expect(h.api.setLook).not.toHaveBeenCalled();
  });

  it('MSG-47: says so in words when no more can be pinned', async () => {
    const h = start({ chats: [chat(C1, 'Minh')], api: { setPinned: vi.fn(async () => fail('pin_limit', 409)) } });
    await flush();
    await openMenu(C1);
    item('pin-chat')!.click();
    await flush();
    expect(h.api.setPinned).toHaveBeenCalled();
    expect(text(root)).toContain('Bạn đã ghim tối đa số cuộc trò chuyện.');
  });

  it('MSG-47: marks a read conversation unread with a dot and no number, and opening it reads it even with nothing new', async () => {
    const m = msg(3, 'minh');
    const h = start({ chats: [withLast(m, { lastReadSeq: 3 })], history: { [C1]: [m] } });
    await flush();
    await openMenu(C1);
    expect(item('mark-read')).toBeNull();
    h.api.conversations.mockImplementation(async () => ok([withLast(m, { lastReadSeq: 3, markedUnread: true })]));
    item('mark-unread')!.click();
    await flush();
    expect(h.api.setMarkedUnread).toHaveBeenCalledWith(C1, true);
    const dot = rows()[0]!.querySelector('[data-marked-unread]')!;
    expect(dot.getAttribute('aria-label')).toBe('Đánh dấu chưa đọc');
    expect(dot.textContent).toBe('');
    expect(rows()[0]!.classList.contains('unread')).toBe(true);

    rows()[0]!.click();
    await flush(); await flush();
    expect(h.api.markRead).toHaveBeenCalledWith(C1, 3);
    expect(rows()[0]!.querySelector('[data-marked-unread]')).toBeNull();
  });

  it('MSG-47: reads a conversation marked unread when it is opened, even one with nothing in it yet', async () => {
    const h = start({ chats: [chat(C1, 'Minh', { markedUnread: true })], history: { [C1]: [] } });
    await flush();
    rows()[0]!.click();
    await flush(); await flush();
    expect(h.api.markRead).toHaveBeenCalledWith(C1, 0);
  });

  it('MSG-59: offers "mark as read" for a conversation with unread messages or a mark, which reads up to its end', async () => {
    const h = start({ chats: [chat(C1, 'Minh', { lastSeq: 7, lastReadSeq: 2, unread: 5 }), chat(C2, 'Lan', { lastSeq: 4, lastReadSeq: 4, markedUnread: true })] });
    await flush();
    await openMenu(C1);
    expect(item('mark-unread')).toBeNull();
    item('mark-read')!.click();
    await flush();
    expect(h.api.markRead).toHaveBeenCalledWith(C1, 7);
    await openMenu(C2);
    item('mark-read')!.click();
    await flush();
    expect(h.api.markRead).toHaveBeenLastCalledWith(C2, 4);
  });

  it('NOT-6: mutes through the same choices as the bell, and unmutes at once', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { muted: true })] });
    await flush();
    await openMenu(C1);
    item('mute-chat')!.click();
    await flush();
    expect(menuEl()).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-mute-panel] [data-mute-for="always"]')!.click();
    await flush();
    expect(h.api.setMute).toHaveBeenCalledWith(C1, true, undefined);
    await openMenu(C2);
    item('unmute-chat')!.click();
    await flush();
    expect(h.api.setMute).toHaveBeenLastCalledWith(C2, false, undefined);
  });

  it('MSG-59: offers a group with a friend from a one-to-one chat only, with that friend ticked on the new-group page', async () => {
    const group: Conversation = { ...chat(C2, 'Nhà'), kind: 'group', peer: null };
    const gone = chat(C3, 'Cũ', { peer: { id: 'u-old', gomId: 'old', displayName: 'Cũ', deleted: true } });
    start({ chats: [chat(C1, 'Minh'), group, gone] });
    await flush();
    await openMenu(C1);
    expect(item('group-with')!.getAttribute('href')).toBe('/groups/new?with=minh');
    expect(item('group-with')!.textContent).toContain('Tạo nhóm với Minh');
    await openMenu(C2);
    expect(item('group-with')).toBeNull();
    await openMenu(C3);
    expect(item('group-with')).toBeNull();
  });

  it('MSG-47: hides a conversation: it leaves the list, and an open one closes', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    await openMenu(C1);
    item('hide-chat')!.click();
    await flush();
    expect(h.api.setHidden).toHaveBeenCalledWith(C1, true);
    expect(h.nav.push).toHaveBeenCalledWith('/');
    expect(root.querySelector('form.composer')).toBeNull();
  });

  it('MSG-47: keeps a conversation the server marks hidden out of the list, and something new said in it brings it back', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { hidden: true, lastSeq: 1 })] });
    await flush();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C1]);
    h.handlers().event(C2, created({ ...msg(2, 'minh', '', at(11), C2), notice: { type: 'left', target: null } }));
    await flush();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C1]);   // a notice does not bring it back
    h.handlers().event(C2, created(msg(3, 'minh', 'Mẹ ơi', at(11), C2)));
    await flush();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C2, C1]);
  });

  it('MSG-47: offers "Hoàn tác" after hiding, which shows it again', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan')] });
    await flush();
    h.api.conversations.mockImplementation(async () => ok([chat(C1, 'Minh', { hidden: true }), chat(C2, 'Lan')]));
    await openMenu(C1);
    item('hide-chat')!.click();
    await flush();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C2]);
    expect(text(root.querySelector('[data-undo-hide]')!)).toContain('Đã ẩn cuộc trò chuyện');
    h.api.conversations.mockImplementation(async () => ok([chat(C1, 'Minh'), chat(C2, 'Lan')]));
    root.querySelector<HTMLButtonElement>('[data-undo]')!.click();
    await flush();
    expect(h.api.setHidden).toHaveBeenLastCalledWith(C1, false);
    expect(root.querySelector('[data-undo-hide]')).toBeNull();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C1, C2]);
  });

  it('MSG-47: takes "Hoàn tác" away after a few seconds', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    await openMenu(C1);
    item('hide-chat')!.click();
    await flush();
    const offer = h.timers.filter((t) => t.ms === 5000 && t.live);
    expect(offer).toHaveLength(1);
    offer[0]!.fn();
    await flush();
    expect(root.querySelector('[data-undo-hide]')).toBeNull();
  });

  it('MSG-47: offers no "Hoàn tác" when hiding failed', async () => {
    start({ chats: [chat(C1, 'Minh')], api: { setHidden: vi.fn(async () => fail('not_allowed', 403)) } });
    await flush();
    await openMenu(C1);
    item('hide-chat')!.click();
    await flush();
    expect(root.querySelector('[data-undo-hide]')).toBeNull();
  });

  it('MSG-28: finds a hidden conversation by search, under "Đã ẩn", and only while something is typed', async () => {
    start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { hidden: true }), chat(C3, 'Lâm', { hidden: true })] });
    await flush();
    expect(root.querySelector('[data-hidden-label]')).toBeNull();
    fill(root, 'input[name="filter"]', 'lan');
    await flush();
    expect(text(root.querySelector('[data-hidden-label]')!)).toBe('Đã ẩn');
    expect([...root.querySelectorAll('[data-hidden-list] [data-chat]')].map((r) => r.getAttribute('data-chat'))).toEqual([C2]);
    expect(root.querySelector('[data-no-match]')).toBeNull();
    fill(root, 'input[name="filter"]', 'zzz');
    await flush();
    expect(root.querySelector('[data-no-match]')).not.toBeNull();
  });

  it('MSG-47: opening a hidden conversation found by search brings it back to the list, here and on the server', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { hidden: true })], history: { [C2]: [msg(1, 'minh', 'xin chào', at(10), C2)] } });
    await flush();
    fill(root, 'input[name="filter"]', 'lan');
    await flush();
    root.querySelector<HTMLElement>(`[data-hidden-list] [data-chat="${C2}"]`)!.click();
    await flush(); await flush();
    expect(h.api.setHidden).toHaveBeenCalledWith(C2, false);
    expect(text(root)).toContain('xin chào');
    fill(root, 'input[name="filter"]', '');
    await flush();
    expect(rows().map((r) => r.getAttribute('data-chat'))).toContain(C2);
    expect(root.querySelector('[data-hidden-label]')).toBeNull();
  });

  it('MSG-47: opening a hidden conversation by its address brings it back too (the card and Back go the same way)', async () => {
    const h = start({ path: `/c/${C2}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { hidden: true })], history: { [C2]: [msg(1, 'minh', 'xin chào', at(10), C2)] } });
    await flush(); await flush();
    expect(h.api.setHidden).toHaveBeenCalledWith(C2, false);
    expect(text(root)).not.toContain('Không tìm thấy cuộc trò chuyện này.');
    expect(rows().map((r) => r.getAttribute('data-chat'))).toEqual([C1, C2]);
  });

  it('MSG-54: takes the address home, and unhides nothing, for a conversation you are not in', async () => {
    const h = start({ path: `/c/${C3}`, chats: [chat(C1, 'Minh')] });
    await flush(); await flush();
    expect(h.nav.replace).toHaveBeenCalledWith('/');
    expect(h.api.setHidden).not.toHaveBeenCalled();
  });

  it('MSG-47: offers "Bỏ ẩn" in the menu of a hidden one found by search', async () => {
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan', { hidden: true })] });
    await flush();
    fill(root, 'input[name="filter"]', 'lan');
    await flush();
    await openMenu(C2);
    expect(item('hide-chat')).toBeNull();
    item('unhide-chat')!.click();
    await flush();
    expect(h.api.setHidden).toHaveBeenCalledWith(C2, false);
    expect(h.api.conversations).toHaveBeenCalledTimes(2);
  });

  it('MSG-47: shows the empty list when every conversation is hidden', async () => {
    start({ chats: [chat(C1, 'Minh', { hidden: true })] });
    await flush();
    expect(rows()).toHaveLength(0);
    expect(text(root)).toContain('Chưa có cuộc trò chuyện nào');
  });

  it('MSG-47: asks before deleting a conversation for you, and a no changes nothing', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    await openMenu(C1);
    item('clear-chat')!.click();
    await flush();
    expect(text(menuEl()!)).toContain('Xóa toàn bộ tin nhắn của cuộc trò chuyện này ở phía bạn? Người khác vẫn thấy chúng.');
    expect(document.activeElement).toBe(menuEl()!.querySelector('[data-confirm-clear]'));
    menuEl()!.querySelector<HTMLButtonElement>('[data-cancel-clear]')!.click();
    await flush();
    expect(h.api.clearConversation).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
  });

  it('MSG-47: deletes the conversation for you: its messages are gone from this page, and opening it again asks the server', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh', 'bí mật')] } });
    await flush();
    expect(text(root)).toContain('bí mật');
    await openMenu(C1);
    item('clear-chat')!.click();
    await flush();
    menuEl()!.querySelector<HTMLButtonElement>('[data-confirm-clear]')!.click();
    await flush();
    expect(h.api.clearConversation).toHaveBeenCalledWith(C1);
    expect(h.nav.push).toHaveBeenCalledWith('/');
    expect(text(root)).not.toContain('bí mật');
    const asked = h.api.history.mock.calls.length;
    h.handlers().conversations();
    await flush();
    h.nav.path = `/c/${C1}`; h.nav.pop();
    await flush();
    expect(h.api.history.mock.calls.length).toBe(asked + 1);
  });

  it('MSG-47: a "cleared" frame from another device drops what this page holds and asks again for an open thread', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh', 'bí mật')] } });
    await flush();
    h.api.history.mockImplementation(async () => ok({ messages: [], hasMore: false, lastSeq: 1 }));
    h.handlers().cleared(C1, 1);
    await flush();
    expect(text(root)).not.toContain('bí mật');
  });
});

describe('quieter menus', () => {
  const pointer = (type: string, init: { pointerType?: string; clientX?: number; clientY?: number } = {}) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerType: init.pointerType ?? 'touch', clientX: init.clientX ?? 100, clientY: init.clientY ?? 100 });
  const menuEl = () => root.querySelector('[data-conversation-menu]');

  it('MSG-59: a finger held on a row (the browser\'s long-press event) opens its menu, and the tap that ends it does not open the conversation', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    h.coarse.value = true;
    await flush();
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    rows()[0]!.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(menuEl()).not.toBeNull();
    rows()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await flush();
    expect(h.nav.push).not.toHaveBeenCalled();
    // The next tap opens it as usual.
    root.querySelector<HTMLElement>('[data-close-row-menu]')!.click();
    await flush();
    rows()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await flush();
    expect(h.nav.push).toHaveBeenCalledWith(`/c/${C1}`);
  });

  it('MSG-59: a finger held on a row for half a second opens its menu too, where the browser sends no long-press event, and not before', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    rows()[0]!.dispatchEvent(pointer('pointerdown'));
    const timer = h.timers[h.timers.length - 1]!;
    expect(timer.ms).toBe(500);
    expect(menuEl()).toBeNull();
    timer.fn();
    await flush();
    expect(menuEl()).not.toBeNull();
    // The tap that ends it does not open the conversation.
    rows()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await flush();
    expect(h.nav.push).not.toHaveBeenCalled();
  });

  it('MSG-59: the click that ends the hold lands on the shade and does not close the menu; a later tap outside does', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    rows()[0]!.dispatchEvent(pointer('pointerdown'));
    h.timers[h.timers.length - 1]!.fn();
    await flush();
    const shade = () => root.querySelector<HTMLElement>('[data-scrim]')!;
    rows()[0]!.dispatchEvent(pointer('pointerup'));
    shade().click();
    await flush();
    expect(menuEl()).not.toBeNull();
    shade().dispatchEvent(pointer('pointerdown'));
    shade().dispatchEvent(pointer('pointerup'));
    shade().click();
    await flush();
    await new Promise((r) => setTimeout(r, 300));
    expect(menuEl()).toBeNull();
  });

  it('MSG-59: the press and the browser\'s long-press event, both arriving, open the menu once', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    h.coarse.value = true;
    await flush();
    rows()[0]!.dispatchEvent(pointer('pointerdown'));
    const timer = h.timers[h.timers.length - 1]!;
    rows()[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await flush();
    const first = menuEl();
    expect(first).not.toBeNull();
    timer.fn();
    await flush();
    expect(menuEl()).toBe(first);
  });

  it('MSG-59: a finger lifted early, or moving on to scroll, opens nothing; a mouse press is not a long press', async () => {
    const h = start({ chats: [chat(C1, 'Minh')] });
    await flush();
    rows()[0]!.dispatchEvent(pointer('pointerdown'));
    let timer = h.timers[h.timers.length - 1]!;
    rows()[0]!.dispatchEvent(pointer('pointerup'));
    timer.fn();
    rows()[0]!.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 100 }));
    timer = h.timers[h.timers.length - 1]!;
    rows()[0]!.dispatchEvent(pointer('pointermove', { clientX: 100, clientY: 140 }));
    timer.fn();
    const before = h.timers.length;
    rows()[0]!.dispatchEvent(pointer('pointerdown', { pointerType: 'mouse' }));
    expect(h.timers.length).toBe(before);
    await flush();
    expect(menuEl()).toBeNull();
  });

  it('MSG-59: a right-click opens the menu where it was made', async () => {
    start({ chats: [chat(C1, 'Minh')] });
    await flush();
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60 });
    rows()[0]!.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(menuEl()).not.toBeNull();
  });

  it('MED-24: a press outside the emoji and sticker panel closes it; a press inside it or on its button does not', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-picker-toggle]')!.click();
    await flush();
    expect(root.querySelector('[data-picker]')).not.toBeNull();
    root.querySelector('[data-picker]')!.dispatchEvent(pointer('pointerdown'));
    root.querySelector('[data-picker-toggle]')!.dispatchEvent(pointer('pointerdown'));
    await flush();
    expect(root.querySelector('[data-picker]')).not.toBeNull();
    root.querySelector('.msgs')!.dispatchEvent(pointer('pointerdown'));
    await flush();
    expect(root.querySelector('[data-picker]')).toBeNull();
  });
});

describe('chat: the information page on a phone', () => {
  const G = '33333333-3333-4333-8333-333333333333';
  const minhCard = { id: 'u-minh', displayName: 'Minh', gomId: 'minh', friend: 'friends' as const, commonGroups: [] };
  const open = async (h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { person: vi.fn(async () => ok(minhCard)) } })) => {
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-page-open]')!.click();
    await flush();
    return h;
  };
  const page = () => root.querySelector<HTMLElement>('[data-info-page]');

  // no requirement: layout and look, from design/design-notes.md
  it('keeps room in the header: search and mute are marked for wide screens only, there is no members icon, and an info button opens the page', async () => {
    start({ path: `/c/${G}`, chats: [{ id: G, kind: 'group', title: 'Nhà', peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, memberCount: 2 }], api: { groupMembers: vi.fn(async () => ok([])) } });
    await flush();
    const head = root.querySelector('.th-head')!;
    expect(head.querySelector('[data-search]')!.classList.contains('wide')).toBe(true);
    expect(head.querySelector('[data-mute]')!.classList.contains('wide')).toBe(true);
    expect(head.querySelector(`a[href^="/groups/"]`)).toBeNull();
    expect(head.querySelector('[data-info-page-open]')).not.toBeNull();
  });

  const groupChat = { id: G, kind: 'group' as const, title: 'Nhà', peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, memberCount: 2 };

  const members = (role: 'leader' | 'deputy' | 'member') => [
    { id: 'u-mom', displayName: 'Mẹ', isMe: true, isFriend: false, gomId: 'mom', request: 'none' as const, role },
    { id: 'u-a', displayName: 'Anh', isMe: false, isFriend: true, gomId: 'anh', request: 'none' as const, role: 'leader' as const },
    { id: 'u-b', displayName: 'Bảo', isMe: false, isFriend: false, gomId: null, request: 'none' as const, role: 'member' as const },
  ];
  const startCard = (role: 'leader' | 'deputy' | 'member', api: Record<string, unknown> = {}) =>
    start({ path: `/c/${G}`, chats: [{ ...groupChat, memberCount: 3, role }], api: { groupMembers: vi.fn(async () => ok(members(role))), joinRequests: vi.fn(async () => ok({ requests: [{ id: 'u-x', displayName: 'Xuân', by: { id: 'u-a', displayName: 'Anh' } }] })), bans: vi.fn(async () => ok({ bans: [] })), ...api } });
  const card = () => root.querySelector<HTMLElement>('[data-group-card]');

  it.each(['[data-group-info]', '[data-group-info-pic]'])('GRP-19: a group\'s %s opens its card, not the information page or panel; the ⓘ opens those', async (sel) => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 899.98px)', media: q }));
    try {
      const h = startCard('member');
      await flush();
      root.querySelector<HTMLButtonElement>(sel)!.click();
      await flush();
      expect(card()).not.toBeNull();
      expect(page()).toBeNull();
      expect(root.querySelector('[data-info-panel]')).toBeNull();
      expect(h.nav.push).not.toHaveBeenCalled();
      card()!.querySelector<HTMLButtonElement>('[data-close-card]')!.click();
      await flush();
      expect(card()).toBeNull();
      root.querySelector<HTMLButtonElement>('[data-info-page-open]')!.click();
      await flush();
      expect(page()).not.toBeNull();
      expect(h.nav.push).toHaveBeenLastCalledWith(`/c/${G}#info`);
    } finally { vi.unstubAllGlobals(); }
  });

  it("GRP-19: opens the group's large picture from its card, when it has one", async () => {
    const h = start({ path: `/c/${G}`, chats: [{ ...groupChat, memberCount: 3, role: 'member', avatar: 'g7' }], api: { groupMembers: vi.fn(async () => ok(members('member'))) } });
    expect(h).toBeTruthy();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush();
    card()!.querySelector<HTMLButtonElement>('[data-group-view]')!.click();
    expect(document.querySelector('[data-picture-viewer] img')!.getAttribute('src')).toBe('/api/avatars/g7/large');
    document.querySelector<HTMLButtonElement>('[data-picture-viewer] [data-viewer-close]')!.click();
  });

  it('GRP-19: opens the group\'s card by itself when Contacts asked for it (?card=1), once, and tidies the address', async () => {
    window.history.replaceState(null, '', `/c/${G}?card=1`);
    try {
      const h = startCard('member');
      await flush();
      expect(card()).not.toBeNull();
      expect(h.nav.replace).toHaveBeenCalledWith(`/c/${G}`);
      card()!.querySelector<HTMLButtonElement>('[data-close-card]')!.click();
      await flush();
      expect(card()).toBeNull();
    } finally { window.history.replaceState(null, '', '/'); }
  });

  it('GRP-19: shows a plain member the picture, name, size, first members and Rời nhóm: no camera, pencil, add or management', async () => {
    startCard('member');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush();
    expect(card()!.querySelector('h2')!.textContent).toBe('Nhà');
    expect(text(card()!.querySelector('.pcard-top small')!)).toBe('3 thành viên');
    expect(card()!.querySelector('[data-group-rename], [data-group-picture], [data-group-add], [data-card-manage]')).toBeNull();
    expect([...card()!.querySelectorAll('[data-card-member]')].map((m) => m.getAttribute('data-card-member'))).toEqual(['u-mom', 'u-a', 'u-b']);
    expect(card()!.querySelector('[data-card-member="u-mom"]')!.tagName).toBe('SPAN');
    expect(text(card()!.querySelector('[data-card-leave]')!)).toBe('Rời nhóm');
    expect(card()!.querySelector('.gnav li:last-child .danger')).not.toBeNull();
  });

  it('GRP-19: gives a leader or deputy the camera, the pencil at the card\'s start opposite the ✕, "Thêm người" and "Quản lý nhóm" with its waiting count', async () => {
    startCard('leader');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush(); await flush();
    const head = card()!.querySelector('.pcard-head')!;
    expect([...head.querySelectorAll('button')].map((b) => b.getAttribute('data-group-rename') !== null ? 'pencil' : b.getAttribute('data-close-card') !== null ? 'close' : '?')).toEqual(['pencil', 'close']);
    expect(card()!.querySelector('[data-group-picture]')).not.toBeNull();
    expect(text(card()!.querySelector('[data-group-add]')!)).toContain('Thêm người');
    expect(text(card()!.querySelector('[data-card-manage]')!)).toContain('Quản lý nhóm 1');
  });

  it('GRP-19: opens a member\'s own card from the strip, and the member list in the panel from the ⋯, closing the group card first', async () => {
    startCard('member', { person: vi.fn(async () => ok({ id: 'u-a', displayName: 'Anh', gomId: 'anh', friend: 'friends', commonGroups: [] })) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush();
    card()!.querySelector<HTMLButtonElement>('[data-card-member="u-a"]')!.click();
    await flush(); await flush();
    expect(root.querySelector('[data-person-card]')).not.toBeNull();
    root.querySelector<HTMLDialogElement>('[data-person-card]')!.dispatchEvent(new Event('close'));
    await flush();
    card()!.querySelector<HTMLButtonElement>('[data-card-more]')!.click();
    await flush();
    expect(card()).toBeNull();
    expect(root.querySelector('[data-info-panel]')).not.toBeNull();
    expect(root.querySelectorAll('[data-info-member]')).toHaveLength(3);
  });

  it('GRP-19: "Quản lý nhóm" on the card opens management in the panel', async () => {
    startCard('leader');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush(); await flush();
    card()!.querySelector<HTMLButtonElement>('[data-card-manage]')!.click();
    await flush();
    expect(card()).toBeNull();
    expect(root.querySelector('[data-request="u-x"]')).not.toBeNull();
  });

  it('GRP-14: renames from the card\'s pencil in a dialog over it, and the card is still there after', async () => {
    const renameGroup = vi.fn(async () => ok(undefined));
    startCard('leader', { renameGroup });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush(); await flush();
    card()!.querySelector<HTMLButtonElement>('[data-group-rename]')!.click();
    await flush();
    expect(root.querySelector('[data-group-dialog]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-gd-close]')!.click();
    await flush();
    expect(root.querySelector('[data-group-dialog]')).toBeNull();
    expect(card()).not.toBeNull();
  });

  it('GRP-4: asks before leaving from the card, over it; a leader with others is told to hand over first', async () => {
    const h = startCard('member');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush();
    card()!.querySelector<HTMLButtonElement>('[data-card-leave]')!.click();
    await flush();
    expect(h.api.leaveGroup).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-info-leave-yes]')!.click();
    await flush();
    expect(h.api.leaveGroup).toHaveBeenCalledWith(G);
    expect(card()).toBeNull();
  });

  it('GRP-4: tells a leader to hand over first', async () => {
    const h = startCard('leader');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush(); await flush();
    card()!.querySelector<HTMLButtonElement>('[data-card-leave]')!.click();
    await flush();
    expect(root.querySelector('[data-info-leader-note]')).not.toBeNull();
    expect(root.querySelector('[data-info-leave-yes]')).toBeNull();
    expect(h.api.leaveGroup).not.toHaveBeenCalled();
  });

  it('GRP-19: with the camera\'s menu open, Escape closes that menu and leaves the card', async () => {
    startCard('leader');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush(); await flush();
    card()!.querySelector<HTMLButtonElement>('[data-group-picture]')!.click();
    await flush();
    const menu = card()!.querySelector<HTMLElement>('[data-row-actions]')!;
    expect(menu).not.toBeNull();
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    menu.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(card()).not.toBeNull();
    expect(card()!.querySelector('[data-row-actions]')).toBeNull();
  });

  it('GRP-19: closes the card on a click on the dimmed area outside it, and on Escape', async () => {
    startCard('member');
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group-info]')!.click();
    await flush();
    card()!.getBoundingClientRect = () => ({ left: 100, right: 300, top: 100, bottom: 300, width: 200, height: 200, x: 100, y: 100, toJSON: () => ({}) });
    card()!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 200 }));
    await flush();
    expect(card()).not.toBeNull();
    card()!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
    await flush();
    expect(card()).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-group-info-pic]')!.click();
    await flush();
    card()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    expect(card()).toBeNull();
  });

  it('UX-9: opens as a step in the history, shows search and mute, and the back button steps back to the thread', async () => {
    const h = await open();
    expect(page()).not.toBeNull();
    expect(text(page()!)).toContain('Thông tin');
    expect(text(page()!)).toContain('Minh');
    expect(page()!.querySelector('[data-info-search]')).not.toBeNull();
    expect(page()!.querySelector('[data-info-mute]')).not.toBeNull();
    expect(h.nav.push).toHaveBeenLastCalledWith(`/c/${C1}#info`);
    page()!.querySelector<HTMLButtonElement>('[data-info-page-close]')!.click();
    await flush();
    expect(h.nav.back).toHaveBeenCalledOnce();
    expect(page()).toBeNull();
    expect(root.querySelector('.msgs')).not.toBeNull();
  });

  it('UX-9: closes on the back gesture too', async () => {
    const h = await open();
    h.nav.back();
    await flush();
    expect(page()).toBeNull();
    expect(h.nav.path).toBe(`/c/${C1}`);
  });

  it('UX-9: searching from the page closes it and opens the search in the thread, without leaving a step to come back to', async () => {
    const h = await open();
    page()!.querySelector<HTMLButtonElement>('[data-info-search]')!.click();
    await flush();
    expect(page()).toBeNull();
    expect(root.querySelector('.searchbar input')).not.toBeNull();
    expect(h.nav.history).toEqual([`/c/${C1}`, `/c/${C1}`]);   // the page's step became the conversation again
  });

  it('UX-9: going to a pinned message from the page closes it and shows the message, without leaving a step to come back to', async () => {
    const pinned = msg(1, 'minh');
    const h = await open(start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [pinned, msg(2, 'mom')] },
      api: { person: vi.fn(async () => ok(minhCard)), pins: vi.fn(async () => ok({ pins: [pinned] })) } }));
    page()!.querySelector<HTMLButtonElement>(`[data-info-pin="${pinned.id}"]`)!.click();
    await flush();
    expect(page()).toBeNull();
    expect(root.querySelector(`[data-msg="${pinned.id}"]`)).not.toBeNull();
    expect(h.nav.history).toEqual([`/c/${C1}`, `/c/${C1}`]);
  });

  it('UX-9: going to the message of a picture opened from the page closes the page too', async () => {
    const picture: Attachment = { id: 'p1', kind: 'image', name: 'a.webp', size: 2048, width: 40, height: 30 };
    const shown = { ...msg(1, 'minh'), attachments: [picture] };
    const listed = { attachment: picture, messageId: shown.id, seq: 1, createdAt: shown.createdAt, sender: shown.sender, body: shown.body };
    await open(start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [shown, msg(2, 'mom')] },
      api: { person: vi.fn(async () => ok(minhCard)), media: vi.fn(async (_c: string, kind: string) => ok({ items: kind === 'image' ? [listed] : [], hasMore: false })) } }));
    await openRow('media');
    page()!.querySelector<HTMLButtonElement>('[data-info-pic="p1"]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-viewer-goto]')!.click();
    await flush();
    expect(page()).toBeNull();
    expect(root.querySelector(`[data-msg="${shown.id}"]`)!.classList.contains('found')).toBe(true);
  });

  it('FRD-9: blocks through the person\'s card, which asks first', async () => {
    await open();
    page()!.querySelector<HTMLButtonElement>('[data-info-block]')!.click();
    await flush(); await flush();
    const card = root.querySelector<HTMLElement>('[data-person-card]')!;
    expect(text(card)).toContain('Chặn Minh?');
  });

  it('CON-10: has no Chặn row for a person whose account is gone', async () => {
    const gone = { ...chat(C1, 'Tài khoản đã xóa'), peer: { id: 'u-gone', displayName: 'Tài khoản đã xóa', gomId: null, deleted: true } };
    start({ path: `/c/${C1}`, chats: [gone], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-page-open]')!.click();
    await flush();
    expect(page()!.querySelector('[data-info-block]')).toBeNull();
  });

  it('MSG-58: offers no block in a group, and no foot at all: leaving is the row above, hiding and clearing are in the list\'s menu', async () => {
    start({ path: `/c/${G}`, chats: [{ id: G, kind: 'group', title: 'Nhà', peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, memberCount: 2 }], api: { groupMembers: vi.fn(async () => ok([])) } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-page-open]')!.click();
    await flush();
    expect(page()!.querySelector('[data-info-block]')).toBeNull();
    expect(page()!.querySelector('.info-foot')).toBeNull();
    expect(page()!.querySelector('[data-info-hide], [data-info-clear]')).toBeNull();
    expect(page()!.querySelector('[data-group-row="leave"]')).not.toBeNull();
  });

  it('UX-37: a part of the page has one heading, its own, and the page\'s back arrow leaves the part', async () => {
    await open();
    page()!.querySelector<HTMLButtonElement>('[data-group-row="media"]')!.click();
    await flush();
    const headings = () => [...page()!.querySelectorAll('.th-head b, .gsub b')].map((b) => b.textContent);
    expect(headings()).toEqual(['Ảnh, video và tệp']);
    // The header's way back stays on a wider window too, where a header's arrow is otherwise hidden.
    expect(page()!.querySelector('.th-head button')!.classList.contains('keep')).toBe(true);
    page()!.querySelector<HTMLButtonElement>('.th-head button')!.click();
    await flush();
    expect(headings()).toEqual(['Thông tin']);
    expect(page()!.querySelector('[data-group-rows]')).not.toBeNull();
  });
});

describe('chat: an account still waiting to be let in', () => {
  it('ACC-18: shows only the waiting screen: no list asked for and no live connection', async () => {
    const h = start({ api: { me: vi.fn(async () => ok({ ...me, standing: 'pending' })) } });
    await flush();
    expect(root.querySelector('[data-waiting="pending"]')).not.toBeNull();
    expect(h.api.conversations).not.toHaveBeenCalled();
    expect(h.live.start).not.toHaveBeenCalled();
  });
});

describe('chat: a reload by itself (a new version)', () => {
  const base = [msg(1, 'minh', 'tin của Minh'), msg(2, 'mom', 'tin của mẹ')];
  const open = (extra: Record<string, unknown> = {}, drafts?: Map<string, string>) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 2 })], history: { [C1]: base }, api: extra, ...(drafts ? { drafts } : {}) });
  const field = () => root.querySelector<HTMLTextAreaElement>('.composer textarea')!;

  it('UX-6: keeps words typed and not sent, for this person, and puts them back after the reload', async () => {
    const h = open();
    await flush();
    compose('Con đang gõ dở');
    expect(h.drafts.get(`mom:${C1}`)).toBe('Con đang gõ dở');
    // The reload: a new page on the same tab's storage.
    root = document.createElement('div');
    document.body.replaceChildren(root);
    open({}, h.drafts);
    await flush();
    expect(field().value).toBe('Con đang gõ dở');
  });

  it('UX-6: forgets the words once they are sent', async () => {
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(3, 'mom', body, at(10), c), clientId }));
    const h = open({ send });
    await flush();
    compose('gửi luôn');
    submitForm();
    await flush();
    expect(send).toHaveBeenCalled();
    expect(h.drafts.has(`mom:${C1}`)).toBe(false);
  });

  it('UX-7: does not keep the words of a sent message being changed, and holds the reload then', async () => {
    const h = open();
    await flush();
    expect(h.busy()).toBe(false);
    root.querySelector(`[data-msg="id2"]`)!.querySelector<HTMLButtonElement>('button[data-menu]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-edit]')!.click();
    await flush();
    compose('tin của mẹ, sửa');
    expect(h.drafts.has(`mom:${C1}`)).toBe(false);
    expect(h.busy()).toBe(true);
  });

  it('UX-7: holds the reload while files are picked and not sent', async () => {
    const h = open({ upload: vi.fn(async () => ok({ id: 'p1', kind: 'image', name: 'a.jpg', size: 3, width: 40, height: 30 } as Attachment)) });
    await flush();
    const input = root.querySelector<HTMLInputElement>('input[name="files"]')!;
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' })], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(h.busy()).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-tray-remove]')!.click();
    await flush();
    expect(h.busy()).toBe(false);
  });
});

describe('call lines (mockups 29 and 30)', () => {
  const callMsg = (seq: number, from: 'mom' | 'minh', outcome: 'completed' | 'missed' | 'declined' | 'busy' | 'failed', seconds = 0): ChatMessage => ({
    ...msg(seq, from, ''),
    notice: { type: 'call', target: null, call: { callerId: from === 'mom' ? 'u-mom' : 'u-minh', outcome, startedAt: at(8, 12), seconds, video: false } },
  });

  it('CAL-7: draws each call as a card on the side of whoever called, worded for the reader, a missed one marked', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [callMsg(1, 'minh', 'completed', 185), callMsg(2, 'mom', 'missed'), callMsg(3, 'minh', 'missed')] } });
    await flush();
    const cards = [...root.querySelectorAll<HTMLElement>('[data-call-line]')];
    expect(cards.map((c) => [c.classList.contains('out') ? 'out' : 'in', text(c.querySelector('b')!)])).toEqual([
      ['in', 'Cuộc gọi thoại'], ['out', 'Không trả lời'], ['in', 'Cuộc gọi nhỡ'],
    ]);
    expect(text(cards[0]!)).toContain(`3:05 · ${clock(at(8, 12))}`);
    expect(text(cards[0]!)).toContain('Cuộc gọi đến');   // which way, for a screen reader
    expect(cards.map((c) => c.querySelector('.call-card')!.classList.contains('missed'))).toEqual([false, false, true]);
    expect(root.querySelector('[data-call-line] button')).toBeNull();   // no "Gọi lại" where this page takes no calls
  });

  const fakeCalls = (ready = true, video = false) => ({ video: vi.fn(() => video), hidden: vi.fn(), turned: vi.fn(), ready: vi.fn(() => ready), start: vi.fn(async () => undefined), frame: vi.fn(), busy: vi.fn(() => false), leaving: vi.fn(), resync: vi.fn() });

  it('CAL-11: a friend\'s chat has a video button where video can be asked for, and a video call\'s line says so and calls back with video', async () => {
    const calls = fakeCalls(true, true);
    const missed = callMsg(1, 'minh', 'missed');
    missed.notice!.call!.video = true;
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [missed] }, calls });
    await flush();
    expect(root.querySelector('[data-call-line] b')!.textContent).toBe('Cuộc gọi video nhỡ');
    root.querySelector<HTMLButtonElement>('[data-video-start]')!.click();
    expect(calls.start).toHaveBeenLastCalledWith(C1, { name: 'Minh', avatar: undefined }, true);
    root.querySelector<HTMLButtonElement>('[data-call-back]')!.click();
    expect(calls.start).toHaveBeenCalledTimes(2);
    expect(calls.start).toHaveBeenLastCalledWith(C1, { name: 'Minh', avatar: undefined }, true);
  });

  it('CAL-7, CAL-1: a friend\'s chat has a call button, and a missed call "Gọi lại", where this page takes calls', async () => {
    const calls = fakeCalls();
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [callMsg(1, 'minh', 'missed'), callMsg(2, 'minh', 'completed', 60)] }, calls });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-call-start]')!.click();
    expect(calls.start).toHaveBeenCalledWith(C1, { name: 'Minh', avatar: undefined }, false);
    expect(root.querySelectorAll('[data-call-back]')).toHaveLength(1);   // only on the missed one
    root.querySelector<HTMLButtonElement>('[data-call-back]')!.click();
    expect(calls.start).toHaveBeenCalledTimes(2);
  });

  it('CAL-1: starts the call by itself when Contacts asked for it (?call=1), once, and tidies the address', async () => {
    window.history.replaceState(null, '', `/c/${C1}?call=1`);
    try {
      const calls = fakeCalls();
      const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], calls });
      await flush();
      expect(calls.start).toHaveBeenCalledTimes(1);
      expect(calls.start).toHaveBeenCalledWith(C1, { name: 'Minh', avatar: undefined }, false);
      expect(h.nav.replace).toHaveBeenCalledWith(`/c/${C1}`);
    } finally { window.history.replaceState(null, '', '/'); }
  });

  it('CAL-1: does not start a call it cannot make when asked for one in a group', async () => {
    window.history.replaceState(null, '', `/c/${C1}?call=1`);
    try {
      const calls = fakeCalls();
      start({ path: `/c/${C1}`, chats: [chat(C1, 'Nhà', { kind: 'group', peer: null, memberCount: 3 })], calls });
      await flush();
      expect(calls.start).not.toHaveBeenCalled();
    } finally { window.history.replaceState(null, '', '/'); }
  });

  it('MSG-58: opens the pictures and files part of the information by itself when asked (?info=media)', async () => {
    window.history.replaceState(null, '', `/c/${C1}?info=media`);
    try {
      const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')] });
      await flush();
      expect(h.nav.replace).toHaveBeenCalledWith(`/c/${C1}`);
      expect(root.querySelector('[data-group-sub-back]')).not.toBeNull();
    } finally { window.history.replaceState(null, '', '/'); }
  });

  it('CAL-1, CAL-10: no call button in a group, with someone no longer a friend, on a page that takes none, or in an app that makes none', async () => {
    const cases: Array<[Conversation, 'ready' | 'none' | 'not ready']> = [
      [chat(C1, 'Nhà', { kind: 'group', peer: null, memberCount: 3 }), 'ready'],
      [chat(C1, 'Minh', { peer: { id: 'u-minh', gomId: null, displayName: 'Minh' } }), 'ready'],
      [chat(C1, 'Minh'), 'none'],
      [chat(C1, 'Minh'), 'not ready'],
    ];
    for (const [c, here] of cases) {
      root = document.createElement('div');
      document.body.replaceChildren(root);
      start({ path: `/c/${C1}`, chats: [c], history: { [C1]: [callMsg(1, 'minh', 'missed')] }, ...(here === 'none' ? {} : { calls: fakeCalls(here === 'ready') }) });
      await flush();
      expect(root.querySelector('[data-call-start]')).toBeNull();
      expect(root.querySelector('[data-call-back]')).toBeNull();
    }
  });

  it('PLT-6: hands call frames to the calls, and holds a reload while a call is on', async () => {
    const calls = fakeCalls();
    const h = start({ chats: [chat(C1, 'Minh')], calls });
    await flush();
    const frame = { kind: 'ended' as const, id: 'k', c: C1, outcome: 'missed' };
    h.handlers().call!(frame);
    expect(calls.frame).toHaveBeenCalledWith(frame);
    expect(h.busy()).toBe(false);
    calls.busy.mockReturnValue(true);
    expect(h.busy()).toBe(true);
  });

  it('CAL-7: shows a call as the last thing in the list, a missed one in red', async () => {
    const missed = callMsg(4, 'minh', 'missed');
    start({ chats: [chat(C1, 'Minh', { lastSeq: 4, unread: 1, lastMessage: { seq: 4, body: '', createdAt: missed.createdAt, sender: missed.sender, call: missed.notice!.call } })] });
    await flush();
    const pv = rows()[0]!.querySelector('.pv')!;
    expect(text(pv)).toBe('Cuộc gọi nhỡ');
    expect(pv.classList.contains('missed-call')).toBe(true);
  });

  it('CAL-7: moves a chat up and counts it unread when a missed call arrives, but not for a call the reader made', async () => {
    const h = start({ chats: [chat(C2, 'An', { lastSeq: 1, lastMessage: { seq: 1, body: 'hi', createdAt: at(11), sender: { id: 'u-an', displayName: 'An' } } }), chat(C1, 'Minh')] });
    await flush();
    h.handlers().event(C1, created(callMsg(1, 'minh', 'missed')));
    await flush();
    expect(rows()[0]!.dataset['chat']).toBe(C1);
    expect(text(rows()[0]!.querySelector('.badge')!)).toBe('1');
    h.handlers().event(C1, created(callMsg(2, 'mom', 'missed')));
    await flush();
    expect(text(rows()[0]!.querySelector('.pv')!)).toBe('Không trả lời');
    expect(text(rows()[0]!.querySelector('.badge')!)).toBe('1');
  });
});

describe('chat: voice messages', () => {
  const sound = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' });
  const voiceAtt = (id: string): Attachment => ({ id, kind: 'file', name: 'Ghi âm.wav', size: 4, width: null, height: null, audio: true });
  /** A recorder that hands back `sound` when stopped, and says whether it was stopped or thrown away. */
  const recorder = () => {
    const r = { stopped: 0, cancelled: 0, stop: vi.fn(async () => { r.stopped++; return sound as Blob | null; }), cancel: vi.fn(() => { r.cancelled++; }) };
    return r;
  };
  const open = (recordVoice: ChatDeps['recordVoice'], extra: Record<string, unknown> = {}) =>
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], history: { [C1]: [], [C2]: [] }, api: extra, ...(recordVoice ? { recordVoice } : {}) });
  const mic = () => root.querySelector<HTMLButtonElement>('.composer [data-voice]');
  const bar = () => root.querySelector<HTMLElement>('[data-recording]');
  const tick = (h: Harness, times = 1) => { for (let i = 0; i < times; i++) h.timers.filter((t) => t.live && t.ms === 1000).at(-1)!.fn(); };

  it('MSG-48: offers the microphone in the send button’s place while there is nothing to send, and the send button once there are words', async () => {
    open(vi.fn());
    await flush();
    expect(mic()!.getAttribute('aria-label')).toBe('Ghi âm tin nhắn thoại');
    expect(root.querySelector('.composer button[type="submit"]')).toBeNull();
    compose('chào');
    await flush();
    expect(mic()).toBeNull();
    expect(root.querySelector('.composer button[type="submit"]')).not.toBeNull();
    compose('');
    await flush();
    expect(mic()).not.toBeNull();
  });

  it('MSG-48: has no microphone where this browser cannot record', async () => {
    open(undefined);
    await flush();
    expect(mic()).toBeNull();
    expect(root.querySelector('.composer button[type="submit"]')).not.toBeNull();
  });

  it('MSG-48: records with a running time out of five minutes, then sends it as a WAV file on its own once it is up', async () => {
    const r = recorder();
    const upload = vi.fn(async () => ok(voiceAtt('v1')));
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(10), c), clientId }));
    const h = open(vi.fn(async () => r), { upload, send });
    await flush();
    mic()!.click();
    await flush();
    expect(text(bar()!.querySelector('[data-voice-time]')!)).toBe('0:00 / 5:00');
    tick(h, 12);
    await flush();
    expect(text(bar()!.querySelector('[data-voice-time]')!)).toBe('0:12 / 5:00');
    expect(h.busy()).toBe(true);   // a reload would lose the recording
    bar()!.querySelector<HTMLButtonElement>('[data-voice-send]')!.click();
    await flush();
    expect(r.stopped).toBe(1);
    const file = (upload.mock.calls[0] as unknown[])[1] as File;
    expect(file.type).toBe('audio/wav');
    expect(file.name).toMatch(/^Ghi âm \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.wav$/);
    expect(send).toHaveBeenCalledWith(C1, 'new-1', '', undefined, ['v1']);
    expect(bar()).toBeNull();
    expect(root.querySelectorAll('[data-tray-item]')).toHaveLength(0);
    expect(h.timers.filter((t) => t.live && t.ms === 1000)).toHaveLength(0);
  });

  it('MSG-34: keeps the sound card, and so a tap on its play button, when the message turns from sending to sent', async () => {
    const r = recorder();
    let sent!: (m: ChatMessage) => void;
    const send = vi.fn(() => new Promise<ReturnType<typeof ok<ChatMessage>>>((resolve) => { sent = (m) => resolve(ok(m)); }));
    open(vi.fn(async () => r), { upload: vi.fn(async () => ok(voiceAtt('v1'))), send });
    await flush();
    mic()!.click();
    await flush();
    bar()!.querySelector<HTMLButtonElement>('[data-voice-send]')!.click();
    await flush();
    const before = root.querySelector('[data-audio="v1"] audio');
    expect(root.querySelector('.mrow[data-state="sending"]')).not.toBeNull();
    expect(before).not.toBeNull();
    sent({ ...msg(1, 'mom', '', at(10), C1), clientId: 'new-1', attachments: [voiceAtt('v1')] });
    await flush();
    expect(root.querySelector('.mrow[data-state="sending"]')).toBeNull();
    expect(root.querySelector('[data-audio="v1"] audio')).toBe(before);   // the same card, not a new one drawn in its place
  });

  it('MSG-48: stops and sends by itself at five minutes', async () => {
    const r = recorder();
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(10), c), clientId }));
    const h = open(vi.fn(async () => r), { upload: vi.fn(async () => ok(voiceAtt('v1'))), send });
    await flush();
    mic()!.click();
    await flush();
    tick(h, 299);
    await flush();
    expect(r.stopped).toBe(0);
    tick(h);
    await flush();
    expect(r.stopped).toBe(1);
    expect(send).toHaveBeenCalledWith(C1, 'new-1', '', undefined, ['v1']);
  });

  it('MSG-48: throws a recording away without sending anything', async () => {
    const r = recorder();
    const upload = vi.fn();
    const h = open(vi.fn(async () => r), { upload });
    await flush();
    mic()!.click();
    await flush();
    bar()!.querySelector<HTMLButtonElement>('[data-voice-cancel]')!.click();
    await flush();
    expect(r.cancelled).toBe(1);
    expect(upload).not.toHaveBeenCalled();
    expect(bar()).toBeNull();
    expect(mic()).not.toBeNull();
    expect(h.timers.filter((t) => t.live && t.ms === 1000)).toHaveLength(0);
  });

  it('MSG-48: throws the recording away when another conversation is opened', async () => {
    const r = recorder();
    const h = open(vi.fn(async () => r));
    await flush();
    mic()!.click();
    await flush();
    h.nav.path = `/c/${C2}`;
    h.nav.pop();
    await flush();
    expect(r.cancelled).toBe(1);
    expect(bar()).toBeNull();
  });

  it('MSG-48: says in words when the microphone is not allowed', async () => {
    open(vi.fn(async () => 'denied' as const));
    await flush();
    mic()!.click();
    await flush();
    expect(bar()).toBeNull();
    expect(text(root)).toContain('Gom chưa được dùng micrô');
  });

  it('MSG-48: says in words when this browser cannot record', async () => {
    open(vi.fn(async () => 'unsupported' as const));
    await flush();
    mic()!.click();
    await flush();
    expect(text(root)).toContain('Trình duyệt này không ghi âm được.');
  });

  it('MSG-48: keeps a voice message that failed to go up in the tray, to try again, and sends it once it is up', async () => {
    const upload = vi.fn().mockResolvedValueOnce(fail('too_large', 413)).mockResolvedValueOnce(ok(voiceAtt('v1')));
    const send = vi.fn(async (c: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(10), c), clientId }));
    open(vi.fn(async () => recorder()), { upload, send });
    await flush();
    mic()!.click();
    await flush();
    bar()!.querySelector<HTMLButtonElement>('[data-voice-send]')!.click();
    await flush();
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector('[data-tray-item] [role="alert"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-tray-retry]')!.click();
    await flush();
    expect(send).toHaveBeenCalledWith(C1, 'new-1', '', undefined, ['v1']);
  });
});

describe('chat: disappearing messages', () => {
  const G = '33333333-3333-4333-8333-333333333333';
  const group = (extra: Partial<Conversation> = {}): Conversation => ({ id: G, kind: 'group', title: 'Nhóm nhà', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 2, ...extra });
  const person = (role: 'leader' | 'deputy' | 'member') => [
    { id: 'u-mom', displayName: 'Mẹ', isMe: true, isFriend: false, gomId: 'mom', request: 'none' as const, role },
    { id: 'u-a', displayName: 'Anh', isMe: false, isFriend: true, gomId: 'anh', request: 'none' as const, role: 'leader' as const },
  ];
  const openInfo = async () => { root.querySelector<HTMLButtonElement>('[data-info]')!.click(); await flush(); };
  const row = () => root.querySelector<HTMLElement>('[data-info-panel] [data-info-disappear]')!;
  beforeEach(() => { try { localStorage.removeItem('gom-info'); } catch { /* nothing to clear */ } });

  it('MSG-46: says in the conversation who turned it on and for how long, and who turned it off', async () => {
    const line = (seq: number, seconds: number): ChatMessage => ({ ...msg(seq, 'minh', '', at(10, seq)), notice: { type: 'disappearing', seconds } });
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [line(1, 86_400), line(2, 900), line(3, 0)] } });
    await flush();
    const said = [...root.querySelectorAll('[data-notice]')].map((n) => text(n));
    expect(said).toEqual(['Minh đã bật tin nhắn tự xóa: 1 ngày', 'Minh đã bật tin nhắn tự xóa: 15 phút', 'Minh đã tắt tin nhắn tự xóa']);
  });

  it('MSG-46: takes a message away at its time, with a timer for the next one due, and shows a clock in the header while it is on', async () => {
    const gone = { ...msg(1, 'minh', 'đã hết giờ'), expiresAt: new Date(NOW.getTime() - 1000).toISOString() };
    const soon = { ...msg(2, 'minh', 'còn 90 giây'), expiresAt: new Date(NOW.getTime() + 90_000).toISOString() };
    const kept = msg(3, 'minh', 'giữ mãi');
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { disappearSeconds: 3600, lastSeq: 3 })], history: { [C1]: [gone, soon, kept] } });
    await flush();
    const shown = text(root.querySelector('.msgs')!);
    expect(shown).not.toContain('đã hết giờ');
    expect(shown).toContain('còn 90 giây');
    expect(shown).toContain('giữ mãi');
    expect(h.timers.filter((t) => t.live && t.ms === 90_000)).toHaveLength(1);
    expect(root.querySelector('[data-disappear-on]')!.getAttribute('aria-label')).toBe('Tin nhắn tự xóa sau 1 giờ');
  });

  it('MSG-46: says what it cannot reach in the open, as a note at the top of its page, with nothing hidden behind an icon', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    await openInfo();
    await openRow('disappear');
    const note = row().querySelector<HTMLElement>('[data-disappear-note]')!;
    expect(text(note)).toContain('ảnh chụp màn hình');
    expect(note.getAttribute('role')).toBe('note');
    expect(row().querySelector('[role="tooltip"], button[aria-expanded]')).toBeNull();
    expect(row().firstElementChild).toBe(note);
  });

  it('MSG-46: lets either person in a one-to-one chat choose how long, from the eight lengths or off', async () => {
    const setDisappear = vi.fn(async () => ok(undefined));
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { setDisappear } });
    await flush();
    await openInfo();
    await openRow('disappear');
    const radios = () => [...row().querySelectorAll<HTMLInputElement>('input[name="disappear"]')];
    expect(radios().map((r) => text(row().querySelector(`label[for="${r.id}"]`)!))).toEqual(['Tắt', '15 phút', '30 phút', '1 giờ', '3 giờ', '6 giờ', '12 giờ', '1 ngày', '1 tuần']);
    expect(radios().find((r) => r.checked)!.value).toBe('');
    const hour = radios().find((r) => r.value === '3600')!;
    hour.checked = true;
    hour.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(setDisappear).toHaveBeenCalledWith(C1, 3600);
    expect(root.querySelector('[data-disappear-on]')).not.toBeNull();
  });

  it('MSG-46: in a group, lets the leader and deputies choose; a member only sees what it is', async () => {
    start({ path: `/c/${G}`, chats: [group({ disappearSeconds: 604_800 })], history: { [G]: [] }, api: { groupMembers: vi.fn(async () => ok(person('member'))) } });
    await flush();
    await openInfo();
    root.querySelector<HTMLElement>('[data-group-row="disappear"]')!.click(); await flush();
    expect(row().querySelector('input[name="disappear"]')).toBeNull();
    expect(text(row().querySelector('[data-disappear-now]')!)).toBe('1 tuần');
    root.replaceChildren();
  });

  it('MSG-46: gives a deputy the choice in a group', async () => {
    start({ path: `/c/${G}`, chats: [group()], history: { [G]: [] }, api: { groupMembers: vi.fn(async () => ok(person('deputy'))) } });
    await flush();
    await openInfo();
    root.querySelector<HTMLElement>('[data-group-row="disappear"]')!.click(); await flush();
    expect(row().querySelector('input[name="disappear"]')).not.toBeNull();
  });

  it('UX-14: puts the choice back and says why when the server refuses it', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { setDisappear: vi.fn(async () => fail('not_friends', 403)) } });
    await flush();
    await openInfo();
    await openRow('disappear');
    const radio = row().querySelector<HTMLInputElement>('input[name="disappear"][value="900"]')!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(root.querySelector('[data-disappear-on]')).toBeNull();
    expect(row().querySelector<HTMLInputElement>('input[name="disappear"]:checked')!.value).toBe('');
  });
});

describe('chat: a one-to-one chat\'s information has the group\'s look', () => {
  const A = '33333333-3333-4333-8333-333333333333';
  const panel = () => root.querySelector<HTMLElement>('[data-info-panel]')!;
  beforeEach(() => { try { localStorage.setItem('gom-info', '1'); } catch { /* nothing to set */ } });
  afterEach(() => { try { localStorage.removeItem('gom-info'); } catch { /* nothing to clear */ } });

  it('MSG-58: shows the picture, the name and the Gom ID, three round actions, then the rows Pictures and files and Disappearing messages', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh', { disappearSeconds: 3600 })], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    expect(panel().querySelector('[data-info-top] h2')!.textContent).toBe('Minh');
    expect(text(panel().querySelector('[data-info-top] small')!)).toBe('@minh');
    expect([...panel().querySelectorAll('.info-actions .btn')].map((b) => b.getAttribute('aria-label'))).toEqual(['Tìm tin nhắn', 'Tắt thông báo', 'Màu và hình nền']);
    const rowsText = [...panel().querySelectorAll('[data-group-rows] [data-group-row]')].map((r) => [r.getAttribute('data-group-row'), text(r)]);
    expect(rowsText).toEqual([['media', 'Ảnh, video và tệp'], ['disappear', 'Tin nhắn tự xóa1 giờ']]);
    expect(panel().querySelector('select')).toBeNull();
    expect(panel().querySelector('.hint')).toBeNull();
  });

  it('MSG-58: opens a row inside the panel with a back arrow, and the back arrow returns to the rows', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    await openRow('disappear');
    expect(panel().querySelector('[data-info-disappear] input[name="disappear"]')).not.toBeNull();
    expect(panel().querySelector('[data-group-rows]')).toBeNull();
    panel().querySelector<HTMLButtonElement>('[data-group-sub-back]')!.click();
    await flush();
    expect(panel().querySelector('[data-group-rows]')).not.toBeNull();
  });

  // no requirement: how the page redraws
  it('draws each view of the panel in a wrapper of its own, so a view that changes fades in as a new one', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const rest = panel().querySelector('.info-view')!;
    expect(rest).not.toBeNull();
    await openRow('media');
    const media = panel().querySelector('.info-view')!;
    expect(media).not.toBe(rest);
    panel().querySelector<HTMLButtonElement>('[data-group-sub-back]')!.click();
    await flush();
    expect(panel().querySelector('.info-view')).not.toBe(media);
  });

  it('GRP-16: gives the announcement channel the same look with only pictures and files', async () => {
    start({ path: `/c/${A}`, chats: [chat(A, 'Thông báo', { kind: 'announce', peer: null })], history: { [A]: [msg(1, 'minh', 'xin chào', at(10, 1), A)] } });
    await flush();
    expect([...panel().querySelectorAll('[data-group-rows] [data-group-row]')].map((r) => r.getAttribute('data-group-row'))).toEqual(['media']);
    expect([...panel().querySelectorAll('.info-actions .btn')].map((b) => b.getAttribute('aria-label'))).toEqual(['Tìm tin nhắn', 'Tắt thông báo']);
  });

  it('MSG-58: ends a friend\'s rows with a red Chặn row, as a group\'s end with Rời nhóm: one list, no separate foot', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { person: vi.fn(async () => ok({ id: 'u-minh', displayName: 'Minh', gomId: 'minh', friend: 'friends', commonGroups: [] })) } });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info-page-open]')!.click();
    await flush();
    const list = root.querySelector('[data-info-page] [data-group-rows]')!;
    expect([...list.querySelectorAll('button')].map((b) => text(b))).toEqual(['Ảnh, video và tệp', 'Tin nhắn tự xóaTắt', 'Chặn']);
    const block = list.querySelector('li:last-child [data-info-block]')!;
    expect(block.classList.contains('danger')).toBe(true);
    expect(block.querySelector('.chev')).not.toBeNull();
    expect(root.querySelector('.info-foot')).toBeNull();
    (block as HTMLButtonElement).click();
    await flush(); await flush();
    expect(text(root.querySelector('[data-person-card]')!)).toContain('Chặn Minh?');
  });
});

describe('chat: the announcements', () => {
  const A = '33333333-3333-4333-8333-333333333333';
  const owner = { ...me, id: 'u-owner', gomId: 'bi_nha', displayName: 'Chủ Gom', isOwner: true };
  const said = (seq: number, body: string): ChatMessage => ({ id: `n${seq}`, seq, conversationId: A, clientId: `c${seq}`, sender: { id: 'u-owner', displayName: 'Chủ Gom' }, body, createdAt: at(9, seq) });
  const news = (extra: Partial<Conversation> = {}): Conversation => ({
    id: A, kind: 'announce', title: null, peer: null, lastSeq: 2, lastReadSeq: 0, unread: 2, memberCount: 5,
    lastMessage: { seq: 2, body: 'Họp mặt Chủ nhật 8h', createdAt: at(9, 2), sender: { id: 'u-owner', displayName: 'Chủ Gom' } }, ...extra,
  });
  const open = (who: 'member' | 'owner' = 'member', path = `/c/${A}`) => start({
    path, chats: [news(), chat(C2, 'Lan')], history: { [A]: [said(1, 'Gom bảo trì lúc 23h'), said(2, 'Họp mặt Chủ nhật 8h')] },
    api: { me: vi.fn(async () => ok(who === 'owner' ? owner : me)) },
  });
  const menuOf = async (id: string) => { root.querySelector<HTMLButtonElement>(`[data-msg="${id}"] button[data-menu]`)!.click(); await flush(); };

  it('GRP-16: is named in the list by the reader’s language, with a megaphone, and its preview names nobody', async () => {
    open('member', '/');
    await flush();
    const row = root.querySelector(`[data-chat="${A}"]`)!;
    expect(text(row.querySelector('.nm')!)).toBe('Bảng tin');
    expect(row.querySelector('.av svg')).not.toBeNull();   // a picture, not initials
    expect(text(row.querySelector('.pv')!)).toBe('Họp mặt Chủ nhật 8h');
    expect(root.querySelector(`[data-chat="${A}"] .badge`)!.textContent).toBe('2');
  });

  it('GRP-16: names nobody in the preview, not even the owner\u2019s own "Bạn:"', async () => {
    start({ path: '/', chats: [news({ lastMessage: { seq: 2, body: 'Tôi đã đăng', createdAt: at(9, 2), sender: { id: 'u-owner', displayName: 'Chủ Gom' } } })], api: { me: vi.fn(async () => ok(owner)) } });
    await flush();
    expect(text(root.querySelector(`[data-chat="${A}"] .pv`)!)).toBe('Tôi đã đăng');
  });

  it('GRP-16: offers mute and mark-unread in its menu, and no pin, hide or delete', async () => {
    open('member', '/');
    await flush();
    root.querySelector<HTMLButtonElement>(`[data-row-menu="${A}"]`)!.click();
    await flush();
    const menu = root.querySelector('[data-conversation-menu]')!;
    expect(menu.querySelector('[data-mute-chat]')).not.toBeNull();
    expect(menu.querySelector('[data-mark-read]')).not.toBeNull();   // it has 2 unread
    for (const gone of ['pin-chat', 'unpin-chat', 'hide-chat', 'clear-chat']) expect(menu.querySelector(`[data-${gone}]`)).toBeNull();
    expect(menu.querySelectorAll('.mi')).toHaveLength(2);
  });

  it('GRP-16: reads as a member: a line under the name, every message on the left, a note where the message field would be', async () => {
    open('member');
    await flush();
    expect(text(root.querySelector('.th-title b')!)).toBe('Bảng tin');
    expect(text(root.querySelector('.th-title small')!)).toBe('Chỉ chủ Gom đăng');
    expect(root.querySelector('form.composer')).toBeNull();
    expect(text(root.querySelector('[data-owner-only]')!)).toBe('Chỉ chủ Gom đăng được ở đây.');
    expect(root.querySelectorAll('.mrow.in')).toHaveLength(2);
    expect(root.querySelector('.mrow.out')).toBeNull();
  });

  it('GRP-16: has the composer for the owner, with their own messages on the left like everyone’s', async () => {
    open('owner');
    await flush();
    expect(root.querySelector('form.composer')).not.toBeNull();
    expect(root.querySelector('[data-owner-only]')).toBeNull();
    expect(root.querySelector('.mrow.out')).toBeNull();
  });

  it('GRP-16: lets a member react and copy but not answer or pin; the owner can pin', async () => {
    open('member');
    await flush();
    expect(root.querySelector('[data-quick-reply]')).toBeNull();
    await menuOf('n1');
    expect(root.querySelector('[data-react]')).not.toBeNull();
    expect(root.querySelector('button[data-copy]')).not.toBeNull();
    expect(root.querySelector('button[data-reply]')).toBeNull();
    expect(root.querySelector('button[data-pin], button[data-unpin]')).toBeNull();
  });

  it('GRP-16: lets the owner pin there', async () => {
    open('owner');
    await flush();
    await menuOf('n1');
    expect(root.querySelector('button[data-pin]')).not.toBeNull();
    expect(root.querySelector('button[data-reply]')).toBeNull();
  });

  it('GRP-16: has no look or disappearing setting in its information, and no swipe arrow on a phone', async () => {
    const h = open('member');
    h.coarse.value = true;
    await flush();
    if (root.querySelector('[data-info-panel]') === null) { root.querySelector<HTMLButtonElement>('button[data-info]')!.click(); await flush(); }   // the panel's open state is kept between tests
    const panel = root.querySelector('[data-info-panel]')!;
    expect(text(panel.querySelector('h2')!)).toBe('Bảng tin');
    expect(text(panel.querySelector('.info-top small')!)).toBe('Chỉ chủ Gom đăng');
    expect(panel.querySelector('[data-info-look]')).toBeNull();
    expect(panel.querySelector('[data-info-disappear]')).toBeNull();
    expect(panel.querySelector('[data-info-mute]')).not.toBeNull();
    expect(root.querySelector('.swipe-ico')).toBeNull();
  });

  it('GRP-16: is not typed in: the owner typing sends nothing', async () => {
    const h = open('owner');
    await flush();
    const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    field.value = 'đang viết';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(h.live.typing).not.toHaveBeenCalled();
  });

  it('GRP-16: is offered to forward into by the owner only', async () => {
    // Forwarding from the announcements to a friend: the list holds the friend, and the channel only for the owner.
    const forwardList = async (who: 'member' | 'owner') => {
      start({
        path: `/c/${A}`, chats: [news(), chat(C2, 'Lan')], history: { [A]: [said(1, 'Gom bảo trì lúc 23h')] },
        api: { me: vi.fn(async () => ok(who === 'owner' ? owner : me)) },
      });
      await flush();
      await menuOf('n1');
      root.querySelector<HTMLButtonElement>('button[data-forward]')!.click();
      await flush();
      return [...root.querySelectorAll('[data-forward-pick]')].map((x) => x.getAttribute('data-forward-pick'));
    };
    expect(await forwardList('member')).toEqual([C2]);
    expect(await forwardList('owner')).toEqual([A, C2]);
  });
});

describe('chat: sharing into Gom (the app)', () => {
  const photo = { url: '/app-share/t1', name: 'anh.jpg', type: 'image/jpeg' };
  const att = (id: string): Attachment => ({ id, kind: 'image', name: 'anh.jpg', size: 2048, width: 40, height: 30 });
  /** The app's side: `give` is what another app shared; `ready` and `done` count what the page said. */
  function app() {
    let give: (share: { text: string; files: Array<{ url: string; name: string; type: string }> }) => void = () => { throw new Error('page did not listen'); };
    const shares = { onShare: (cb: typeof give) => { give = cb; }, ready: vi.fn(), done: vi.fn() };
    return { shares, give: (s: Parameters<typeof give>[0]) => give(s) };
  }
  const picks = () => [...root.querySelectorAll('[data-share-pick]')].map((x) => x.getAttribute('data-share-pick'));

  afterEach(() => { vi.unstubAllGlobals(); });

  it('PLT-10: says it is ready once the list is drawn, and shows the picker only when something was shared', async () => {
    const a = app();
    start({ chats: [chat(C1, 'Minh')], shares: a.shares });
    expect(a.shares.ready).not.toHaveBeenCalled();
    await flush();
    expect(a.shares.ready).toHaveBeenCalledOnce();
    expect(root.querySelector('[data-share-panel]')).toBeNull();
    a.give({ text: 'xem cái này', files: [] });
    await flush();
    expect(root.querySelector('[data-share-panel]')).not.toBeNull();
    expect(text(root.querySelector('[data-share-panel] .fw-text')!)).toBe('xem cái này');
    expect(picks()).toEqual([C1]);
  });

  it('PLT-10: puts shared words in the message field of the conversation picked, after what is there, and sends nothing', async () => {
    const a = app();
    const h = start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], shares: a.shares, drafts: new Map([[`${me.gomId}:${C2}`, 'đang viết']]) });
    await flush();
    a.give({ text: 'https://example.com/bai', files: [] });
    await flush();
    root.querySelector<HTMLButtonElement>(`[data-share-pick="${C2}"]`)!.click();
    await flush();
    expect(root.querySelector('[data-share-panel]')).toBeNull();
    expect(h.nav.path).toBe(`/c/${C2}`);
    expect(root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!.value).toBe('đang viết\nhttps://example.com/bai');
    expect(h.drafts.get(`${me.gomId}:${C2}`)).toBe('đang viết\nhttps://example.com/bai');   // kept across a reload too
    expect(a.shares.done).toHaveBeenCalledOnce();
    expect(h.live.start).toHaveBeenCalledOnce();   // no send: the message is the person's to send
  });

  it('PLT-10: cuts shared words to what a message takes, so the field is never over its limit', async () => {
    const a = app();
    start({ chats: [chat(C1, 'Minh')], shares: a.shares });
    await flush();
    const most = JSON.parse(document.body.dataset['limits']!).messageChars as number;
    a.give({ text: 'x'.repeat(most + 500), files: [] });
    await flush();
    root.querySelector<HTMLButtonElement>(`[data-share-pick="${C1}"]`)!.click();
    await flush();
    expect(root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!.value).toHaveLength(most);
  });

  it('PLT-10: reads the files from the app into the tray of the conversation picked, then tells the app it is done', async () => {
    const a = app();
    const upload = vi.fn(async () => ok(att('u1')));
    const fetched = vi.fn(async () => new Response('JPEG'));
    vi.stubGlobal('fetch', fetched);
    start({ chats: [chat(C1, 'Minh')], shares: a.shares, api: { upload } });
    await flush();
    a.give({ text: '', files: [photo] });
    await flush();
    expect(text(root.querySelector('[data-share-panel] .hint')!)).toBe('1 ảnh');
    root.querySelector<HTMLButtonElement>(`[data-share-pick="${C1}"]`)!.click();
    await flush();
    expect(fetched).toHaveBeenCalledWith('/app-share/t1', expect.objectContaining({ credentials: 'omit' }));
    expect(a.shares.done).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledOnce();
    const sent = (upload.mock.calls[0] as unknown as [string, File])[1];
    expect([sent.name, sent.type]).toEqual(['anh.jpg', 'image/jpeg']);
    expect(root.querySelectorAll('[data-tray-item]')).toHaveLength(1);
  });

  it('PLT-10: says how many files could not be read, and still opens the conversation with the rest', async () => {
    const a = app();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    const h = start({ chats: [chat(C1, 'Minh')], shares: a.shares });
    await flush();
    a.give({ text: 'chào', files: [photo, { ...photo, url: '/app-share/t2' }] });
    await flush();
    root.querySelector<HTMLButtonElement>(`[data-share-pick="${C1}"]`)!.click();
    await flush();
    expect(h.nav.path).toBe(`/c/${C1}`);
    expect(text(root.querySelector('.note')!)).toContain('Không đọc được 2 tệp.');
    expect(root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!.value).toBe('chào');
  });

  it('PLT-10: cancelling tells the app to delete its copies, and puts nothing anywhere', async () => {
    const a = app();
    const h = start({ chats: [chat(C1, 'Minh')], shares: a.shares });
    await flush();
    a.give({ text: 'chào', files: [] });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-cancel-share]')!.click();
    await flush();
    expect(a.shares.done).toHaveBeenCalledOnce();
    expect(root.querySelector('[data-share-panel]')).toBeNull();
    expect(h.nav.path).toBe('/');
    expect(h.drafts.size).toBe(0);
  });

  it('GRP-16: lists the announcements channel for the owner only, and narrows the list by what is typed', async () => {
    const A = '33333333-3333-4333-8333-333333333333';
    const news = chat(A, 'Thông báo', { kind: 'announce' });
    const listFor = async (who: typeof me) => {
      const a = app();
      start({ chats: [news, chat(C1, 'Minh'), chat(C2, 'Lan')], shares: a.shares, api: { me: vi.fn(async () => ok(who)) } });
      await flush();
      a.give({ text: 'chào', files: [] });
      await flush();
      return picks();
    };
    expect(await listFor(me)).toEqual([C1, C2]);
    expect(await listFor({ ...me, isOwner: true })).toEqual([A, C1, C2]);
    const field = root.querySelector<HTMLInputElement>('[data-share-search]')!;
    field.value = 'lan';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(picks()).toEqual([C2]);
  });
});

describe('chat: what has reached you and what you have read', () => {
  const two = () => [chat(C1, 'Minh', { lastSeq: 1, lastReadSeq: 1 }), chat(C2, 'Lan')];
  const go = async (id: string) => { root.querySelector<HTMLAnchorElement>(`a[data-chat="${id}"]`)!.click(); await flush(); };
  /** The open thread scrolled to `top` of 1000 px, with 100 px of it on screen. */
  const scrollTo = async (top: number) => {
    const box = root.querySelector<HTMLElement>('.msgs')!;
    Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 100, configurable: true });
    box.scrollTop = top;
    box.dispatchEvent(new Event('scroll'));
    await flush();
  };
  const badge = (id: string) => root.querySelector(`[data-chat="${id}"] .badge`)?.textContent ?? null;
  const opened = async (opts: Parameters<typeof start>[0] = {}) => {
    const h = start({ path: `/c/${C1}`, chats: two(), history: { [C1]: [msg(1, 'minh')] }, ...opts });
    await flush();
    return h;
  };

  it('DLV-1: catches up a thread loaded earlier when it is opened after a reconnect, and only once', async () => {
    const h = await opened();
    await go(C2);
    h.handlers().state(false);
    h.handlers().state(true);
    await flush();
    expect(h.live.sync).not.toHaveBeenCalledWith(C1, 1);

    await go(C1);
    await go(C2);
    await go(C1);

    expect(h.live.sync.mock.calls.filter((c) => c[0] === C1)).toEqual([[C1, 1]]);
  });

  it('DLV-10: marks a one-to-one chat read when it is opened again, even if the person\'s card never came', async () => {
    const h = await opened({ api: { personCard: vi.fn(async () => fail('server', 500)) } });
    await go(C2);
    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();

    await go(C1);

    expect(h.api.markRead).toHaveBeenCalledWith(C1, 2);
  });

  it('DLV-10: does not count as read what arrives while you are scrolled up, until you come back down', async () => {
    const h = await opened();
    await scrollTo(200);

    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();
    expect(h.api.markRead).not.toHaveBeenCalledWith(C1, 2);
    expect(badge(C1)).toBe('1');

    await scrollTo(900);

    expect(h.api.markRead).toHaveBeenCalledWith(C1, 2);
    expect(badge(C1)).toBeNull();
  });

  it('DLV-10: marks read and clears the notification when the window comes to the front', async () => {
    const h = await opened();
    h.visible.value = false;
    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();
    expect(h.api.markRead).not.toHaveBeenCalledWith(C1, 2);
    h.notes.mockClear();

    h.visible.value = true;
    window.dispatchEvent(new Event('focus'));
    await flush();

    expect(h.api.markRead).toHaveBeenCalledWith(C1, 2);
    expect(h.notes).toHaveBeenCalledWith(C1);
  });

  it('DLV-10: clears the notification of a message that arrives while you are reading', async () => {
    const h = await opened();
    h.notes.mockClear();

    h.handlers().event(C1, created(msg(2, 'minh')));
    await flush();

    expect(h.notes).toHaveBeenCalledWith(C1);
  });

  it('DLV-10: takes in what you read on another device: no badge, no notification', async () => {
    const h = await opened({ path: '/', chats: [chat(C1, 'Minh', { lastSeq: 3, lastReadSeq: 1, unread: 2 })] });
    const asked = (h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length;

    h.handlers().readElsewhere!(C1, 3);
    await flush();

    expect(badge(C1)).toBeNull();
    expect(h.notes).toHaveBeenCalledWith(C1, true);
    expect((h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length).toBe(asked);
  });

  it('NOT-17: opening Gom closes the notification of a chat read elsewhere, and keeps an unread one\'s', async () => {
    const h = start({ chats: [chat(C1, 'Minh', { lastSeq: 3, lastReadSeq: 3 }), chat(C2, 'Lan', { lastSeq: 2, lastReadSeq: 1, unread: 1 })] });
    await flush();

    expect(h.notes.mock.calls).toEqual([[C1, true]]);
  });

  it('NOT-17: a thread read elsewhere has its notification closed too, once none the person follows is unread', async () => {
    const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
    const h = start({ chats: [
      { ...chat(C1, 'Nhà', { lastSeq: 1, lastReadSeq: 1 }), kind: 'group', threads: [T1], threadUnread: 0 },
      { ...chat(C2, 'Lớp', { lastSeq: 1, lastReadSeq: 1 }), kind: 'group', threads: [T2], threadUnread: 2 },
    ] });
    await flush();

    expect(h.notes.mock.calls).toEqual([[C1, true], [T1, true], [C2, true]]);
  });

  it('NOT-17: connecting again closes the notification of a chat read while away', async () => {
    const chats = vi.fn(async () => ok([chat(C1, 'Minh', { lastSeq: 3, lastReadSeq: 1, unread: 2 })]));
    const h = start({ api: { conversations: chats } });
    await flush();
    expect(h.notes).not.toHaveBeenCalled();

    chats.mockImplementation(async () => ok([chat(C1, 'Minh', { lastSeq: 3, lastReadSeq: 3 })]));
    h.handlers().state(true);
    await flush();

    expect(h.notes).toHaveBeenCalledWith(C1, true);
  });

  it('DLV-10: asks for the list again when another device read only part of it, and keeps the notification', async () => {
    const h = await opened({ path: '/', chats: [chat(C1, 'Minh', { lastSeq: 3, lastReadSeq: 1, unread: 2 })] });
    const asked = (h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length;

    h.handlers().readElsewhere!(C1, 2);
    await flush();

    expect((h.api.conversations as ReturnType<typeof vi.fn>).mock.calls.length).toBe(asked + 1);
    expect(h.notes).not.toHaveBeenCalled();
  });

  it('MSG-9: keeps a message that was turned away across a reload, still failed and not sent again by itself', async () => {
    const h = await opened({ api: { send: vi.fn(async () => fail('not_friends', 403)) } });
    compose('đừng mất');
    submitForm();
    await flush();
    expect(h.outbox.items).toMatchObject([{ clientId: 'new-1', body: 'đừng mất', failed: { error: 'not_friends' } }]);

    const send = vi.fn(async () => fail('not_friends', 403));
    document.body.replaceChildren(root = document.createElement('div'));
    await opened({ outbox: h.outbox.items, api: { send } });

    expect(root.querySelector('[data-msg="new-1"]')!.getAttribute('data-state')).toBe('failed');
    expect(root.querySelector('button[data-retry]')).not.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('DLV-7: asks from before the gap again when the server said to slow down', async () => {
    const h = await opened();
    h.handlers().event(C1, created(msg(5, 'minh')));
    expect(h.live.sync).toHaveBeenLastCalledWith(C1, 1);
    h.live.sync.mockClear();

    h.handlers().slow(C1);
    h.timers.find((t) => t.live && t.ms === 1000)!.fn();

    expect(h.live.sync).toHaveBeenCalledWith(C1, 1);
  });
});

describe('chat: whether the window is in front', () => {
  const looks = (visibility: string, focus: boolean) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility as DocumentVisibilityState);
    vi.spyOn(document, 'hasFocus').mockReturnValue(focus);
    onTestFinished(() => { vi.restoreAllMocks(); });
  };

  it('DLV-10: needs the page shown and, in a browser, its window in use; the app has only the one window', () => {
    looks('visible', false);
    expect([inFront(false), inFront(true)]).toEqual([false, true]);
    looks('visible', true);
    expect(inFront(false)).toBe(true);
    looks('hidden', true);
    expect([inFront(false), inFront(true)]).toEqual([false, false]);
  });
});

describe('chat: telling the server what has reached this device', () => {
  const two = () => [chat(C1, 'Minh', { lastSeq: 3, lastReadSeq: 1, deliveredSeq: 1 }), chat(C2, 'Lan', { lastSeq: 2, lastReadSeq: 2, deliveredSeq: 2 })];

  it('DLV-10: says so for each conversation the list shows it did not have yet', async () => {
    const h = start({ chats: two() });
    await flush();

    expect((h.api.markDelivered as ReturnType<typeof vi.fn>).mock.calls).toEqual([[C1, 3]]);
  });

  it('DLV-10: says so once for a burst of arriving messages, and never for your own', async () => {
    const h = start({ chats: two() });
    await flush();
    const said = h.api.markDelivered as ReturnType<typeof vi.fn>;
    said.mockClear();

    h.handlers().events(C2, [created(msg(3, 'minh', 'a', at(11), C2)), created(msg(4, 'minh', 'b', at(11), C2))], false);
    h.handlers().event(C1, created(msg(4, 'mom')));
    await flush();

    expect(said.mock.calls).toEqual([[C2, 4]]);
  });
});

describe('chat: small comforts', () => {
  const setup = async (api: Record<string, unknown> = {}, recordVoice?: ChatDeps['recordVoice']) => {
    const send = vi.fn(async () => ok({ ...msg(2, 'mom', 'x'), clientId: 'new-1' }));
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, api: { send, ...api }, ...(recordVoice ? { recordVoice } : {}) });
    await flush();
    return { send, h, field: () => root.querySelector<HTMLTextAreaElement>('textarea')! };
  };
  const escape = (el: HTMLElement) => { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); };

  it('MSG-18: pressing the send button leaves the focus in the message field, so a phone keeps its keyboard', async () => {
    await setup();
    compose('chào');
    await flush();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    root.querySelector('.composer button[type="submit"]')!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('MSG-48: the microphone that takes the send button’s place ignores a tap for half a second, so a double tap does not record', async () => {
    const recordVoice = vi.fn(async () => 'denied' as const);
    const { h } = await setup({}, recordVoice);
    const mic = () => root.querySelector<HTMLButtonElement>('.composer [data-voice]')!;
    compose('chào');
    await flush();
    root.querySelector<HTMLButtonElement>('.composer button[type="submit"]')!.click();
    await flush();
    mic().click();
    await flush();
    expect(recordVoice).not.toHaveBeenCalled();
    h.timers.filter((t) => t.live && t.ms === 500).at(-1)!.fn();
    mic().click();
    await flush();
    expect(recordVoice).toHaveBeenCalledOnce();
  });

  it('MSG-12: Escape takes back an answer being written, keeping the words', async () => {
    const { field } = await setup();
    root.querySelector<HTMLButtonElement>('button[data-reply], button[data-quick-reply]')!.click();
    await flush();
    compose('đang viết');
    expect(root.querySelector('[data-replybar]')).not.toBeNull();
    escape(field());
    await flush();
    expect(root.querySelector('[data-replybar]')).toBeNull();
    expect(field().value).toBe('đang viết');
  });

  it('MSG-59: the list menu comes in groups that belong together', async () => {
    start({ chats: [chat(C1, 'Minh')] });
    await flush();
    rows()[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await flush();
    const groups = [...root.querySelectorAll('[data-conversation-menu] .mi-group')].map((g) => [...g.querySelectorAll('.mi')].map((i) => [...i.attributes].map((a) => a.name).find((n) => n.startsWith('data-'))));
    expect(groups).toEqual([
      ['data-group-with'],
      ['data-pin-chat', 'data-mark-unread', 'data-mute-chat'],
      ['data-look-chat', 'data-words-chat', 'data-hide-chat'],
      ['data-block-chat', 'data-clear-chat'],
    ]);
  });
});

describe('chat: the up arrow', () => {
  const up = async () => { root.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); await flush(); };

  it('MSG-11: in an empty field opens your last message to change it', async () => {
    start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'mom', 'câu của mẹ'), msg(2, 'minh', 'câu của Minh')] } });
    await flush();
    await up();
    expect(root.querySelector('[data-editbar]')).not.toBeNull();
    expect(root.querySelector('textarea')!.value).toBe('câu của mẹ');
  });

  it('MSG-11: does nothing with words in the field, or on a phone', async () => {
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'mom', 'câu của mẹ')] } });
    await flush();
    compose('đang viết');
    await up();
    expect(root.querySelector('[data-editbar]')).toBeNull();
    compose('');
    h.coarse.value = true;
    await up();
    expect(root.querySelector('[data-editbar]')).toBeNull();
  });
});

describe('chat: the list shows what is typed, and can show the unread ones alone', () => {
  const rowText = (id: string) => text(root.querySelector(`[data-chat="${id}"]`)!);
  const pick = async (value: string) => {
    const radio = root.querySelector<HTMLInputElement>(`input[name="chats-shown"][value="${value}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  };

  it('MSG-50: shows words typed and not sent in place of the last message, in a chat that is not open', async () => {
    start({ chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], drafts: new Map([[`mom:${C1}`, 'về trễ nha']]) });
    await flush();
    expect(rowText(C1)).toContain('Nháp: về trễ nha');
    expect(rowText(C2)).not.toContain('Nháp');
  });

  it('MSG-50: "Chưa đọc" leaves the unread ones; "Tất cả" brings the rest back', async () => {
    start({ chats: [{ ...chat(C1, 'Minh'), unread: 2 }, chat(C2, 'Lan')] });
    await flush();
    await pick('unread');
    expect(rows().map((r) => r.dataset.chat)).toEqual([C1]);
    await pick('all');
    expect(rows()).toHaveLength(2);
  });

  it('MSG-50: says so when there is nothing unread', async () => {
    start({ chats: [chat(C1, 'Minh')] });
    await flush();
    await pick('unread');
    expect(root.querySelector('[data-no-unread]')).not.toBeNull();
  });
});

describe('chat: the desktop app announces new messages', () => {
  type Note = { c: string; title: string; body: string };
  /** The part of the desktop app the chat page uses: what it was asked to show, the badge, and a way to click a notification. */
  function fakeDesktop(level: 'words' | 'name' | 'nothing' = 'words') {
    const notes: Note[] = [];
    const badges: number[] = [];
    let opened: (c: string) => void = () => undefined;
    const desktop: NonNullable<ChatDeps['desktop']> = {
      notify: (n) => { notes.push(n); },
      unread: (n) => { badges.push(n); },
      onOpen: (cb) => { opened = cb; },
      settings: () => ({ notifications: true, level, closeToTray: true }),
    };
    return { desktop, notes, badges, click: (c: string) => opened(c) };
  }
  const here = { path: '/' };

  it('FRD-16: announces nothing from someone you blocked', async () => {
    const d = fakeDesktop();
    const group = chat(C1, 'Gia đình', { kind: 'group', title: 'Gia đình', peer: null });
    const h = start({ path: '/', chats: [group], desktop: d.desktop, api: { blocks: vi.fn(async () => ok([{ id: 'u-minh', displayName: 'Minh' }])) } });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'chào')));
    await flush();
    expect(d.notes).toEqual([]);
  });

  it('PLT-12: announces a message from someone else that is not being read: the name over the words', async () => {
    const d = fakeDesktop();
    const h = start({ path: here.path, chats: [chat(C1, 'Minh')], desktop: d.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'ăn cơm chưa con?')));
    await flush();
    expect(d.notes).toEqual([{ c: C1, title: 'Minh', body: 'ăn cơm chưa con?' }]);
  });

  it('NOT-2: says the sender\'s name before the words in a group', async () => {
    const d = fakeDesktop();
    const h = start({ path: '/', chats: [chat(C1, 'Gia đình', { kind: 'group', title: 'Gia đình', peer: null })], desktop: d.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'tối nay về sớm')));
    await flush();
    expect(d.notes).toEqual([{ c: C1, title: 'Gia đình', body: 'Minh: tối nay về sớm' }]);
  });

  it('PLT-12: does not announce your own message, a muted conversation, or what is being read right here', async () => {
    const d = fakeDesktop();
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Bố', { muted: true })], desktop: d.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'mom', 'của tôi')));
    h.handlers().event(C2, created(msg(1, 'minh', 'đã tắt tiếng', at(10, 1), C2)));
    h.handlers().event(C1, created(msg(2, 'minh', 'đang đọc')));   // C1 is open, and the window is in front
    await flush();
    expect(d.notes).toEqual([]);
  });

  it('PLT-12: announces a message in the open conversation when the window is hidden (closed to the tray)', async () => {
    const d = fakeDesktop();
    const h = start({ path: `/c/${C1}`, chats: [chat(C1, 'Minh')], desktop: d.desktop });
    await flush();
    h.visible.value = false;
    h.handlers().event(C1, created(msg(1, 'minh', 'có ai không')));
    await flush();
    expect(d.notes).toEqual([{ c: C1, title: 'Minh', body: 'có ai không' }]);
  });

  it('PLT-12: announces a muted conversation again once its mute has ended', async () => {
    const d = fakeDesktop();
    const h = start({ path: '/', chats: [chat(C1, 'Minh', { muted: true, mutedUntil: new Date(NOW.getTime() + 60_000).toISOString() })], desktop: d.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'trong lúc tắt')));
    later.ms = 120_000;
    h.handlers().event(C1, created(msg(2, 'minh', 'hết tắt rồi')));
    await flush();
    expect(d.notes.map((n) => n.body)).toEqual(['hết tắt rồi']);
  });

  it('PLT-12, MSG-51: says less at the person\'s level, and never the words of a conversation whose words are hidden', async () => {
    const name = fakeDesktop('name');
    let h = start({ path: '/', chats: [chat(C1, 'Minh')], desktop: name.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'bí mật')));
    await flush();
    expect(name.notes).toEqual([{ c: C1, title: 'Minh', body: 'Tin nhắn mới' }]);

    const nothing = fakeDesktop('nothing');
    h = start({ path: '/', chats: [chat(C1, 'Minh')], desktop: nothing.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'bí mật')));
    await flush();
    expect(nothing.notes).toEqual([{ c: C1, title: 'Gom', body: 'Tin nhắn mới' }]);

    const hidden = fakeDesktop('words');
    h = start({ path: '/', chats: [chat(C1, 'Minh', { wordsHidden: true })], desktop: hidden.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', 'bí mật')));
    await flush();
    expect(hidden.notes).toEqual([{ c: C1, title: 'Minh', body: 'Tin nhắn mới' }]);
  });

  it('E2E-62: notifies an encrypted message with the words it may show, and "Tin nhắn mới" for one it may not', async () => {
    const d = fakeDesktop('words');
    const h = start({ path: '/', chats: [chat(C1, 'Minh')], desktop: d.desktop });
    await flush();
    const sealed = { keyNumber: 1, device: 'd', ciphertext: '', signature: '' };
    const opened = (seq: number, body: string, noteWords: string | null | undefined) => created({ ...msg(seq, 'minh', body), sealed, ...(noteWords === undefined ? {} : { noteWords }) } as ChatMessage);
    h.handlers().event(C1, opened(1, 'dài hơn một trăm', 'dài hơn'));
    h.handlers().event(C1, opened(2, 'không mở được', null));
    h.handlers().event(C1, opened(3, '', undefined));
    await flush();
    expect(d.notes.map((n) => n.body)).toEqual(['dài hơn', 'Tin nhắn mới', 'Tin nhắn mới']);
  });

  it('E2E-62: says the same for one that arrived while the page was not connected', async () => {
    const d = fakeDesktop('words');
    const last = (seq: number, body: string) => ({ seq, body, createdAt: '2026-12-25T10:00:00Z', sender: { id: 'u-minh', displayName: 'Minh' } });
    const missed = { ...last(2, 'không mở được'), noteWords: null };
    let chats = [chat(C1, 'Minh', { lastMessage: last(1, 'x') })];
    const h = start({ path: '/', chats, desktop: d.desktop, api: { conversations: vi.fn(async () => ok(structuredClone(chats))) } });
    await flush();
    chats = [chat(C1, 'Minh', { unread: 1, lastSeq: 2, lastMessage: missed })];
    h.handlers().state(true);
    await flush();
    expect(d.notes.map((n) => n.body)).toEqual(['Tin nhắn mới']);
  });

  it('NOT-6: counts the unread messages of conversations that are not muted for the badge', async () => {
    const d = fakeDesktop();
    const h = start({ path: '/', chats: [chat(C1, 'Minh', { unread: 3 }), chat(C2, 'Bố', { unread: 5, muted: true })], desktop: d.desktop });
    await flush();
    expect(d.badges.at(-1)).toBe(3);
    h.handlers().event(C1, created(msg(1, 'minh', 'thêm')));
    await flush();
    expect(d.badges.at(-1)).toBe(4);
  });

  it('NOT-9: opens the conversation of a notification that was clicked, and ignores one it does not know', async () => {
    const d = fakeDesktop();
    const h = start({ path: '/', chats: [chat(C1, 'Minh'), chat(C2, 'Bố')], desktop: d.desktop });
    await flush();
    d.click('99999999-9999-4999-8999-999999999999');
    await flush();
    expect(h.nav.push).not.toHaveBeenCalled();
    d.click(C2);
    await flush();
    expect(h.nav.push).toHaveBeenCalledWith(`/c/${C2}`);
  });

  it('NOT-5: replaces the notification of a message taken back with the recalled words, quietly', async () => {
    const d = fakeDesktop();
    const h = start({ path: '/', chats: [chat(C1, 'Minh')], desktop: d.desktop });
    await flush();
    const m = msg(1, 'minh', 'gửi nhầm chỗ');
    h.handlers().event(C1, created(m));
    h.handlers().event(C1, recalled(m, 2));
    h.handlers().event(C1, recalled(m, 2));
    await flush();
    expect(d.notes.slice(1)).toEqual([{ c: C1, title: 'Minh', body: 'Tin nhắn đã được thu hồi', quiet: true }]);
  });

  it('NOT-5: says nothing of a recall below the level "words", or of a message it never announced or that was read here', async () => {
    const name = fakeDesktop('name');
    let h = start({ path: '/', chats: [chat(C1, 'Minh')], desktop: name.desktop });
    await flush();
    const m = msg(1, 'minh', 'gửi nhầm chỗ');
    h.handlers().event(C1, created(m));
    h.handlers().event(C1, recalled(m, 2));
    await flush();
    expect(name.notes).toHaveLength(1);

    const words = fakeDesktop();
    h = start({ path: '/', chats: [chat(C1, 'Minh', { muted: true })], desktop: words.desktop });
    await flush();
    h.handlers().event(C1, created(m));
    h.handlers().event(C1, recalled(m, 2));
    await flush();
    expect(words.notes).toEqual([]);

    const read = fakeDesktop();
    h = start({ path: '/', chats: [chat(C1, 'Minh')], history: { [C1]: [m] }, desktop: read.desktop });
    await flush();
    h.handlers().event(C1, created(m));
    read.click(C1);
    await flush();
    h.handlers().event(C1, recalled(m, 2));
    await flush();
    expect(read.notes).toHaveLength(1);
  });

  it('PLT-12: announces, after a reconnect, the newest message of each chat that arrived meanwhile, once', async () => {
    const d = fakeDesktop();
    const C3 = '33333333-3333-4333-8333-333333333333';
    const C4 = '44444444-4444-4444-8444-444444444444';
    let list = [chat(C1, 'Minh'), chat(C2, 'Bố', { muted: true }), chat(C3, 'Cô'), withLast(msg(1, 'minh', 'cũ rồi', at(9), C4), { unread: 1, title: 'Dì' })];
    const h = start({ path: '/', api: { conversations: vi.fn(async () => ok(structuredClone(list))) }, desktop: d.desktop });
    await flush();
    expect(d.notes).toEqual([]);   // what was waiting when the page opened is not announced
    list = [
      withLast(msg(2, 'minh', 'lúc máy ngủ'), { unread: 2 }),
      withLast(msg(1, 'minh', 'đã tắt tiếng', at(10), C2), { unread: 1, muted: true, title: 'Bố' }),
      withLast(msg(1, 'mom', 'tôi gửi từ điện thoại', at(10), C3), { title: 'Cô' }),
      list[3]!,
    ];
    h.handlers().state(true);
    await flush();
    h.handlers().state(true);
    await flush();
    expect(d.notes).toEqual([{ c: C1, title: 'Minh', body: 'lúc máy ngủ' }]);
  });

  it('NOT-5: replaces the notification when the list after a reconnect says the message was taken back', async () => {
    const d = fakeDesktop();
    let list = [chat(C1, 'Minh')];
    const h = start({ path: '/', api: { conversations: vi.fn(async () => ok(structuredClone(list))) }, desktop: d.desktop });
    await flush();
    const m = msg(1, 'minh', 'gửi nhầm chỗ');
    h.handlers().event(C1, created(m));
    const back = withLast(m, { lastSeq: 2 });
    list = [{ ...back, lastMessage: { ...back.lastMessage!, body: '', deleted: true } }];
    h.handlers().state(true);
    await flush();
    expect(d.notes.map((n) => n.body)).toEqual(['gửi nhầm chỗ', 'Tin nhắn đã được thu hồi']);
  });

  it('PLT-12: is as it was without the desktop app', async () => {
    const h = start({ path: '/', chats: [chat(C1, 'Minh')] });
    await flush();
    expect(() => h.handlers().event(C1, created(msg(1, 'minh', 'bình thường')))).not.toThrow();
  });
});

describe('chat: removing someone else\u2019s message', () => {
  const theirs = msg(1, 'minh', 'tin của Minh');
  const group = (extra: Record<string, unknown>) => [withLast(theirs, { kind: 'group', peer: null, title: 'Nhà mình', memberCount: 3, lastReadSeq: 1, ...extra })];
  const open = (extra: Record<string, unknown>, api: Record<string, unknown> = {}) => start({ path: `/c/${C1}`, chats: group(extra), history: { [C1]: [theirs] }, api });
  const row = () => root.querySelector('[data-msg="id1"]')!;
  const menu = async () => { row().querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush(); };

  it('MSG-60: a leader removes it after being asked, and the line says it was removed', async () => {
    const h = open({ role: 'leader' }, { removeMessage: vi.fn(async () => ok(undefined)) });
    await flush();
    await menu();
    root.querySelector<HTMLButtonElement>('button[data-remove]')!.click();
    await flush();
    expect(h.api.removeMessage).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('button[data-confirm-remove]')!.click();
    await flush();
    expect(h.api.removeMessage).toHaveBeenCalledWith(C1, 'id1');
    expect(text(row())).toContain('Tin nhắn đã bị gỡ');
    expect(text(row())).not.toContain('tin của Minh');
  });

  it.each(['member', 'deputy'])('MSG-60: a %s is not offered it', async (role) => {
    open({ role });
    await flush();
    await menu();
    expect(root.querySelector('button[data-hide]')).not.toBeNull();
    expect(root.querySelector('button[data-remove]')).toBeNull();
  });

  it('MSG-61: a removal heard of from the server is shown as removed, in the thread and the list', async () => {
    const h = open({ role: 'member' });
    await flush();
    h.handlers().event(C1, { seq: 2, kind: 'deleted', message: { ...theirs, body: '', deleted: true, removed: true } });
    await flush();
    expect(text(row())).toContain('Tin nhắn đã bị gỡ');
    expect(text(root.querySelector('.items')!)).toContain('Tin nhắn đã bị gỡ');
  });
});

describe('chat: reporting to the owner', () => {
  const mine = msg(1, 'mom', 'của mẹ');
  const theirs = msg(2, 'minh', 'tin của Minh');
  const row = (id: string) => root.querySelector(`[data-msg="${id}"]`)!;
  const open = async (chats: ReturnType<typeof withLast>[], api: Record<string, unknown> = {}) => {
    const report = vi.fn();
    start({ path: `/c/${C1}`, chats, history: { [C1]: [mine, theirs] }, api, report });
    await flush();
    return report;
  };
  const menuOf = async (id: string) => { row(id).querySelector<HTMLButtonElement>('button[data-menu]')!.click(); await flush(); };

  it('RPT-4: another person\u2019s message can be reported, with blocking offered for a friend', async () => {
    const report = await open([withLast(theirs, { lastReadSeq: 2 })]);
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-report]')!.click();
    await flush();
    expect(report).toHaveBeenCalledWith({ name: 'Minh', conversationId: C1, messageId: 'id2', canBlock: true });
  });

  it.each([true, false])('RPT-4: in a group, blocking is offered for a friend only (friend: %s)', async (isFriend) => {
    const members = [{ id: 'u-minh', displayName: 'Minh', isMe: false, isFriend, gomId: isFriend ? 'minh' : null, request: 'none', role: 'member' }];
    const report = await open([withLast(theirs, { kind: 'group', peer: null, title: 'Nhà mình', lastReadSeq: 2 })], { groupMembers: vi.fn(async () => ok(members)) });
    await menuOf('id2');
    root.querySelector<HTMLButtonElement>('button[data-report]')!.click();
    await flush();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ canBlock: isFriend }));
  });

  it('RPT-2: your own message offers no report', async () => {
    await open([withLast(theirs, { lastReadSeq: 2 })]);
    await menuOf('id1');
    expect(root.querySelector('button[data-recall]')).not.toBeNull();
    expect(root.querySelector('button[data-report]')).toBeNull();
  });

  it('RPT-2: the announcements offer no report', async () => {
    await open([withLast(theirs, { kind: 'announce', peer: null, lastReadSeq: 2 })]);
    await menuOf('id2');
    expect(root.querySelector('button[data-hide]')).not.toBeNull();
    expect(root.querySelector('button[data-report]')).toBeNull();
  });
});

describe('chat: pulled down', () => {
  it('PLT-24: fetches the list again, in the page', async () => {
    let pulled: () => Promise<void> = async () => { throw new Error('not handed over'); };
    const chats = [chat(C1, 'Minh')];
    const h = start({ chats, pullFetch: (f) => { pulled = f; } });
    await flush();
    chats.push(chat(C2, 'Lan'));

    await pulled();
    await flush();
    expect(rows()).toHaveLength(2);
    expect(h.live.retryNow).toHaveBeenCalled();
  });

  it('PLT-24: starts the page over when it could not be loaded at first', async () => {
    let pulled: () => Promise<void> = async () => { throw new Error('not handed over'); };
    const reachable = { value: false };
    start({ chats: [chat(C1, 'Minh')], pullFetch: (f) => { pulled = f; }, api: { me: vi.fn(async () => reachable.value ? ok(me) : fail('network', 0)) } });
    await flush();
    expect(rows()).toHaveLength(0);
    reachable.value = true;

    await pulled();
    await flush();
    expect(rows()).toHaveLength(1);
  });
});
