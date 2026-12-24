import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mountFriends } from '../Scripts/pages/friends.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, ok, flush, text } from './helpers.js';

/**
 * Contacts, by what it must do (docs/requirements.md, area CON, and FRD). Every title starts with the requirement it shows. These are the
 * cases the older tests in friends.test.ts leave open: the edges of a rule (a name that is not a letter, a finger that moves exactly so
 * far), what a refusal looks like, and what the page says to a screen reader.
 */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false };
const person = (gomId: string, displayName: string, id = `u-${gomId}`) => ({ id, gomId, displayName });
const direct = (gomId: string, displayName: string, at: string | null) =>
  ({ id: `d-${gomId}`, kind: 'direct', title: displayName, peer: { gomId, displayName }, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: at === null ? null : { createdAt: at } });
const group = (id: string, title: string | null, extra: object = {}) =>
  ({ id, kind: 'group', title, peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, memberCount: 4, ...extra });

function mount(over: Record<string, unknown> = {}, go = vi.fn()) {
  const api = fakeApi({
    me: vi.fn(async () => ok(me)),
    friends: vi.fn(async () => ok({ friends: [], incoming: [], outgoing: [] })),
    blocks: vi.fn(async () => ok([])),
    conversations: vi.fn(async () => ok([])),
    person: vi.fn(async () => fail('user_not_found', 404)),
    ...over,
  });
  mountFriends(root, api, go, 'https://gom.test');
  return { api, go };
}
const pick = (tab: 'friends' | 'groups') => { const r = root.querySelector<HTMLInputElement>(`input[name="contacts-tab"][value="${tab}"]`)!; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); };
const type = (value: string) => { const f = root.querySelector<HTMLInputElement>('input[name="find"]')!; f.value = value; f.dispatchEvent(new Event('input', { bubbles: true })); };
const ids = (selector: string) => [...root.querySelectorAll(selector)].map((r) => r.getAttribute('data-friend') ?? r.getAttribute('data-group'));
const touch = (el: Element, type: string, x = 5, y = 5) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerType: 'touch', clientX: x, clientY: y }));

describe('an error with a page open on a phone', () => {
  it('CON-7: a refused "add by ID" is said in the pane, which is all a phone shows', async () => {
    mount({ askFriend: vi.fn(async () => fail('user_not_found', 404)) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-plus]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-add-friend]')!.click(); await flush();
    const field = root.querySelector<HTMLInputElement>('#friend-id')!;
    field.value = 'nobody'; field.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector('form[data-add]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush();
    expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(root.querySelector('.contacts-pane [role="alert"]')).not.toBeNull();
  });
});

describe('the lists', () => {
  it('CON-2: a name that starts with no letter goes under "#", after Z', async () => {
    mount({ friends: vi.fn(async () => ok({ friends: [person('a', 'Zoe'), person('b', '7 Eleven'), person('c', 'Anh')], incoming: [], outgoing: [] })) });
    await flush();
    expect([...root.querySelectorAll('[data-letter]')].map((h) => h.getAttribute('data-letter'))).toEqual(['A', 'Z', '#']);
    expect(ids('[data-letter="#"] + ul [data-friend]')).toEqual(['b']);
  });

  it('CON-2: "Gần đây" leaves out a friend never written to, and a group with no message', async () => {
    const friends = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((g) => person(g, `Bạn ${g}`));
    const talked = [direct('a', 'Bạn a', '2026-12-01T10:00:00Z'), direct('b', 'Bạn b', '2026-12-02T10:00:00Z'), direct('c', 'Bạn c', null)];
    mount({ friends: vi.fn(async () => ok({ friends, incoming: [], outgoing: [] })), conversations: vi.fn(async () => ok(talked)) });
    await flush();
    expect(ids('[data-recent] + ul [data-friend]')).toEqual(['b', 'a']);
  });

  it('CON-2: a search of spaces is no search: "Gần đây" still shows', async () => {
    const friends = ['a', 'b', 'c', 'd', 'e', 'f'].map((g) => person(g, `Bạn ${g}`));
    mount({ friends: vi.fn(async () => ok({ friends, incoming: [], outgoing: [] })), conversations: vi.fn(async () => ok(friends.map((f, i) => direct(f.gomId, f.displayName, `2026-12-0${i + 1}T10:00:00Z`)))) });
    await flush();
    type('   '); await flush();
    expect(root.querySelector('[data-recent]')).not.toBeNull();
    expect(root.querySelectorAll('[data-friend]').length).toBeGreaterThan(6);
  });

  it('CON-2: groups are searched by name, A to Z, and a group with no name still has a row', async () => {
    mount({ conversations: vi.fn(async () => ok([group('g1', 'Xóm trọ'), group('g2', 'Bạn đại học'), group('g3', null)])) });
    await flush();
    pick('groups'); await flush();
    expect(ids('[data-group]')).toEqual(['g3', 'g2', 'g1']);
    expect(text(root.querySelector('[data-group="g3"]')!)).toContain('…');
    type('xom'); await flush();
    expect(ids('[data-group]')).toEqual(['g1']);
  });

  it('CON-1: the search says what it looks for, in each tab', async () => {
    mount();
    await flush();
    const field = () => root.querySelector<HTMLInputElement>('input[name="find"]')!;
    expect(field().placeholder).toBe(say.friends.findFriends);
    expect(field().getAttribute('aria-label')).toBe(say.friends.findFriends);
    pick('groups'); await flush();
    expect(field().placeholder).toBe(say.friends.findGroups);
    expect(field().getAttribute('aria-label')).toBe(say.friends.findGroups);
  });

  it('UX-4: nothing but a hint shows until the person is known; a refused "me" says why', async () => {
    mount({ me: vi.fn(async () => fail('server', 500)) });
    await flush();
    expect(root.querySelector('input[name="find"]')).toBeNull();
    expect(root.querySelector('[role="alert"], .error')).not.toBeNull();
  });

  it('UX-4: a list the server would not give says so, and the others still show', async () => {
    const friends = { friends: [person('a', 'An')], incoming: [], outgoing: [] };
    mount({ friends: vi.fn(async () => ok(friends)), blocks: vi.fn(async () => fail('server', 500)), conversations: vi.fn(async () => ok([group('g1', 'Nhà')])) });
    await flush();
    expect(ids('[data-friend]')).toEqual(['a']);
    expect(root.querySelector('[role="alert"], .error')).not.toBeNull();
    pick('groups'); await flush();
    expect(ids('[data-group]')).toEqual(['g1']);
  });
});

describe('the pane on the right', () => {
  const lists = { friends: [person('minh', 'Minh')], incoming: [{ ...person('lan', 'Lan', 'u-lan'), createdAt: '2026-12-01T09:00:00Z' }], outgoing: [] };
  const card = { id: 'u-minh', displayName: 'Minh', avatar: null, cover: null, about: null, gomId: 'minh', friend: 'friends', commonGroups: [] };
  const open = (api = {}) => mount({ friends: vi.fn(async () => ok(lists)), person: vi.fn(async () => ok(card)), ...api });
  const title = () => text(root.querySelector('.contacts-pane h1')!);

  it('CON-3: the open row is marked, and only that one', async () => {
    const two = { ...lists, friends: [person('minh', 'Minh'), person('an', 'An')] };
    open({ friends: vi.fn(async () => ok(two)) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-friend="minh"] [data-select]')!.click(); await flush();
    expect(root.querySelector('[data-friend="minh"] [data-select]')!.getAttribute('aria-current')).toBe('true');
    expect(root.querySelector('[data-friend="an"] [data-select]')!.hasAttribute('aria-current')).toBe(false);
  });

  it('CON-3: the pane is titled for what it holds: the friend, the form, the requests', async () => {
    open();
    await flush();
    expect(title()).toBe(say.friends.title);
    root.querySelector<HTMLButtonElement>('[data-friend="minh"] [data-select]')!.click(); await flush();
    expect(title()).toBe('Minh');
    root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await flush();
    expect(title()).toBe(say.friends.incoming);
    expect(root.querySelector('[data-action="open-requests"]')!.getAttribute('aria-current')).toBe('true');
    root.querySelector<HTMLButtonElement>('[data-plus]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-add-friend]')!.click(); await flush();
    expect(title()).toBe(say.friends.addFriend);
    expect(root.querySelector('[data-action="open-requests"]')!.hasAttribute('aria-current')).toBe(false);
  });

  // no requirement: how often the page asks the server
  it('a friend\'s card is asked for once, however often the page is opened', async () => {
    const { api } = open();
    await flush();
    for (let i = 0; i < 2; i++) { root.querySelector<HTMLButtonElement>('[data-friend="minh"] [data-select]')!.click(); await flush(); }
    expect(api.person).toHaveBeenCalledTimes(1);
    expect(api.person).toHaveBeenCalledWith('u-minh');
  });

  it('CON-3: a card that could not be had leaves the page as it was, with the actions', async () => {
    open({ person: vi.fn(async () => fail('user_not_found', 404)) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-friend="minh"] [data-select]')!.click(); await flush();
    expect(root.querySelector('[data-person="minh"] [data-action="message"]')).not.toBeNull();
    expect(root.querySelector('[data-about]')).toBeNull();
  });

  it('UX-4: a failed "Nhắn tin" says why and goes nowhere', async () => {
    const { go } = open({ openDirect: vi.fn(async () => fail('server', 500)) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-friend="minh"] [data-select]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-person="minh"] [data-action="message"]')!.click(); await flush();
    expect(go).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"], .error')).not.toBeNull();
  });

  it('CON-3: on a phone, opening a friend keeps the address and makes one entry of the history', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 899.98px'), media: q })) as typeof window.matchMedia;
    try {
      history.replaceState(null, '', '/friends?tab=x');
      open();
      await flush();
      root.querySelector<HTMLButtonElement>('[data-friend="minh"] [data-select]')!.click(); await flush();
      expect(location.pathname + location.search).toBe('/friends?tab=x');
      expect(history.state).toEqual({ gomContacts: true });
    } finally { window.matchMedia = real; }
  });

  it('CON-7: the status names the person in lower case, and the field is emptied', async () => {
    const askFriend = vi.fn(async () => ok({ status: 'sent' }));
    open({ askFriend });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-plus]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-add-friend]')!.click(); await flush();
    const field = root.querySelector<HTMLInputElement>('#friend-id')!;
    field.value = '  Bao  '; field.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush();
    expect(askFriend).toHaveBeenCalledWith('Bao');
    expect(text(root.querySelector('[data-add-status]')!)).toContain('bao');
    expect(text(root.querySelector('[data-add-status]')!)).not.toContain('Bao');
    expect(root.querySelector<HTMLInputElement>('#friend-id')!.value).toBe('');
  });

  it('UX-2: a form submitted is not sent twice while the first is out', async () => {
    let finish: (v: unknown) => void = () => {};
    const askFriend = vi.fn(() => new Promise((r) => { finish = r; }));
    open({ askFriend });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-plus]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-add-friend]')!.click(); await flush();
    const field = root.querySelector<HTMLInputElement>('#friend-id')!;
    field.value = 'bao'; field.dispatchEvent(new Event('input', { bubbles: true }));
    const form = root.querySelector('form')!;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(askFriend).toHaveBeenCalledTimes(1);
    expect(root.querySelector<HTMLButtonElement>('form button[type="submit"]')!.disabled).toBe(true);
    finish(ok({ status: 'sent' })); await flush();
    expect(root.querySelector<HTMLButtonElement>('form button[type="submit"]')!.disabled).toBe(false);
  });
});

describe('the menus', () => {
  const friends = { friends: [person('minh', 'Minh')], incoming: [], outgoing: [] };
  const groups = [group('g1', 'Gia đình', { memberCount: 1, role: 'leader' }), group('g2', 'Xóm', { memberCount: 2, role: 'leader' })];
  const fresh = (over = {}) => mount({ friends: vi.fn(async () => ok(friends)), conversations: vi.fn(async () => ok(groups)), ...over });
  const row = () => root.querySelector('[data-friend="minh"]')!;
  const menuOpen = () => root.querySelector('[data-row-actions]') !== null;

  it('CON-5: a finger that moves as far as the slop still holds, one pixel more is scrolling', async () => {
    vi.useFakeTimers();
    fresh(); await vi.advanceTimersByTimeAsync(0);
    touch(row(), 'pointerdown', 0, 0); touch(row(), 'pointermove', 10, 0);
    await vi.advanceTimersByTimeAsync(600);
    expect(menuOpen()).toBe(true);
    touch(row(), 'pointerup');
    await vi.advanceTimersByTimeAsync(500);
    root.querySelector<HTMLElement>('[data-scrim]')!.click();
    await vi.advanceTimersByTimeAsync(400);
    expect(menuOpen()).toBe(false);
    touch(row(), 'pointerdown', 0, 0); touch(row(), 'pointermove', 8, 7);   // about 10.6 px
    await vi.advanceTimersByTimeAsync(600);
    expect(menuOpen()).toBe(false);
  });

  it('CON-4: a mouse press held down opens nothing', async () => {
    vi.useFakeTimers();
    fresh(); await vi.advanceTimersByTimeAsync(0);
    row().dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { pointerType: 'mouse', clientX: 5, clientY: 5 }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(menuOpen()).toBe(false);
  });

  it('CON-4: a new press ends the old hold, so only the last one opens a menu', async () => {
    vi.useFakeTimers();
    fresh(); await vi.advanceTimersByTimeAsync(0);
    touch(row(), 'pointerdown');
    await vi.advanceTimersByTimeAsync(300);
    touch(row(), 'pointerdown');   // a second finger, the first not lifted
    await vi.advanceTimersByTimeAsync(300);
    expect(menuOpen()).toBe(false);   // the first hold's 500 ms are past
    await vi.advanceTimersByTimeAsync(200);
    expect(menuOpen()).toBe(true);
  });

  it('CON-5: a menu is told to a screen reader, as open and as closed', async () => {
    fresh(); await flush();
    const more = root.querySelector<HTMLButtonElement>('[data-more="minh"]')!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click(); await flush();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('[data-row-actions]')!.getAttribute('tabindex')).toBe('-1');
    const plus = root.querySelector<HTMLButtonElement>('[data-plus]')!;
    expect(plus.getAttribute('aria-expanded')).toBe('false');
    plus.click(); await flush();
    expect(plus.getAttribute('aria-expanded')).toBe('true');
  });

  it('CON-5: Escape closes a menu and the focus goes back to what opened it, for a friend, a group and the "+"', async () => {
    fresh(); await flush();
    const escape = () => root.querySelector('[data-row-actions]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (const [open, back] of [['[data-more="minh"]', '[data-more="minh"]'], ['[data-plus]', '[data-plus]']] as const) {
      root.querySelector<HTMLButtonElement>(open)!.click(); await flush();
      escape(); await flush();
      expect(menuOpen()).toBe(false);
      expect(document.activeElement).toBe(root.querySelector(back));
    }
    pick('groups'); await flush();
    root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush();
    escape(); await flush();
    expect(menuOpen()).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-more-group="g1"]'));
  });

  it('UX-15: closing a friend\'s menu by Escape or a tap on the shade sends nothing', async () => {
    const { api, go } = fresh(); await flush();
    for (const close of [() => root.querySelector('[data-row-actions]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), () => root.querySelector<HTMLElement>('[data-scrim]')!.click()]) {
      root.querySelector<HTMLButtonElement>('[data-more="minh"]')!.click(); await flush();
      close(); await flush();
      expect(menuOpen()).toBe(false);
    }
    for (const act of [api.unfriend, api.block, api.openDirect, go]) expect(act).not.toHaveBeenCalled();
  });

  it('UX-15: another key leaves a menu open', async () => {
    fresh(); await flush();
    root.querySelector<HTMLButtonElement>('[data-more="minh"]')!.click(); await flush();
    root.querySelector('[data-row-actions]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await flush();
    expect(menuOpen()).toBe(true);
  });

  it('CON-4: opening a second row\'s menu closes the first, and asking for the same one again changes nothing', async () => {
    mount({ friends: vi.fn(async () => ok({ ...friends, friends: [person('minh', 'Minh'), person('an', 'An')] })) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-more="minh"]')!.click(); await flush();
    const first = root.querySelector('[data-row-actions]');
    root.querySelector<HTMLButtonElement>('[data-more="minh"]')!.click(); await flush();
    expect(root.querySelector('[data-row-actions]')).toBe(first);
    root.querySelector<HTMLButtonElement>('[data-more="an"]')!.click(); await flush();
    expect(root.querySelectorAll('[data-row-actions]')).toHaveLength(1);
    expect(root.querySelector('[data-row-actions]')!.getAttribute('aria-label')).toBe(say.friends.optionsFor('An'));
  });

  it('CON-4: a group\'s menu is not the friend\'s, and opening one shuts the other', async () => {
    fresh(); await flush();
    root.querySelector<HTMLButtonElement>('[data-more="minh"]')!.click(); await flush();
    pick('groups'); await flush();
    expect(menuOpen()).toBe(false);
    root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush();
    expect(root.querySelector('[data-row-actions]')!.getAttribute('aria-label')).toBe(say.friends.optionsFor('Gia đình'));
    root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush();
    expect(root.querySelectorAll('[data-row-actions]')).toHaveLength(1);
  });

  it('CON-4: a group muted until a time already past is offered the mute, one muted with no end the unmute', async () => {
    const menuOf = async (over: object) => {
      fresh({ conversations: vi.fn(async () => ok([group('g1', 'Gia đình', over)])) }); await flush();
      pick('groups'); await flush();
      root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush();
      return [...root.querySelectorAll('[data-row-actions] [role="menuitem"]')].map((b) => text(b));
    };
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect(await menuOf({ muted: true, mutedUntil: past })).toContain(say.common.mute);
    expect(await menuOf({ muted: true, mutedUntil: future })).toContain(say.common.unmute);
    expect(await menuOf({ muted: true, mutedUntil: null })).toContain(say.common.unmute);
    expect(await menuOf({ muted: false, mutedUntil: future })).toContain(say.common.mute);
  });

  it('UX-4: muting a group that fails says why and keeps the menu\'s page as it was', async () => {
    fresh({ setMute: vi.fn(async () => fail('server', 500)) }); await flush();
    pick('groups'); await flush();
    root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-mute-group]')!.click(); await flush();
    expect(root.querySelector('[role="alert"], .error')).not.toBeNull();
  });

  it('CON-6: a leader alone in a group may leave at once, a leader with one other must hand over', async () => {
    const leave = async (id: string) => {
      pick('groups'); await flush();
      root.querySelector<HTMLButtonElement>(`[data-more-group="${id}"]`)!.click(); await flush();
      root.querySelector<HTMLButtonElement>('[data-leave-group]')!.click(); await flush();
    };
    fresh(); await flush();
    await leave('g1');
    expect(root.querySelector('[data-confirm-leave]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-cancel-leave]')!.click(); await flush();
    await leave('g2');
    expect(root.querySelector('[data-confirm-leave]')).toBeNull();
  });

  it('CON-6: choosing another tab drops a leave question that was open', async () => {
    fresh(); await flush();
    pick('groups'); await flush();
    root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-leave-group]')!.click(); await flush();
    expect(root.querySelector('[data-leave-ask]')).not.toBeNull();
    pick('friends'); await flush(); pick('groups'); await flush();
    expect(root.querySelector('[data-leave-ask]')).toBeNull();
  });
});

describe('a request, and what comes of an answer', () => {
  const lan = { ...person('lan', 'Lan', 'u-lan'), createdAt: '2026-12-01T09:00:00Z' };
  const nam = { ...person('nam', 'Nam', 'u-nam'), createdAt: '2026-12-01T09:00:00Z' };
  const lists = { friends: [], incoming: [lan, nam], outgoing: [] };
  const cardOf = (who: { id: string; displayName: string; gomId: string }) => ({ id: who.id, displayName: who.displayName, avatar: null, cover: null, about: `about ${who.displayName}`, gomId: who.gomId, friend: 'received', commonGroups: [] });
  const openRequests = async (over = {}) => { const m = mount({ friends: vi.fn(async () => ok(lists)), ...over }); await flush(); root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await flush(); return m; };
  const tap = async (g: string) => { root.querySelector<HTMLButtonElement>(`[data-incoming="${g}"] [data-action="open-request"]`)!.click(); await flush(); };

  it('UX-15: Escape closes the request card, and answers nothing', async () => {
    const { api } = await openRequests({ person: vi.fn(async () => ok(cardOf(lan))) });
    await tap('lan');
    const dialog = root.querySelector('[data-request-card]')!;
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await flush();
    expect(root.querySelector('[data-request-card]')).toBeNull();
    expect(api.acceptFriend).not.toHaveBeenCalled();
    expect(api.withdrawFriend).not.toHaveBeenCalled();
  });

  it('UX-15: another key leaves the card open', async () => {
    await openRequests({ person: vi.fn(async () => ok(cardOf(lan))) });
    await tap('lan');
    root.querySelector('[data-request-card]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); await flush();
    expect(root.querySelector('[data-request-card]')).not.toBeNull();
  });

  // no requirement: how the browser's dialog is opened
  it('the card is a modal one, opened once, however often the page is drawn again', async () => {
    const show = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: show, configurable: true });
    onTestFinished(() => { delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal; });
    await openRequests({ person: vi.fn(async () => ok(cardOf(lan))) });
    await tap('lan');
    expect(show).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>('[data-request-card] [data-action="block"]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-request-block-no]')!.click(); await flush();
    expect(show).toHaveBeenCalledTimes(1);
    expect(root.querySelector<HTMLDialogElement>('[data-request-card]')!.open).toBe(true);
  });

  it('FRD-10: a card that arrives after another request was opened is not shown on it', async () => {
    const slow: Record<string, (v: unknown) => void> = {};
    const person = vi.fn((id: string) => new Promise((r) => { slow[id] = r; }));
    await openRequests({ person });
    await tap('lan');
    root.querySelector<HTMLButtonElement>('[data-close-request]')!.click(); await flush();
    await tap('nam');
    slow['u-lan']!(ok(cardOf(lan))); await flush();
    expect(root.querySelector('[data-request-about]')).toBeNull();
    slow['u-nam']!(ok(cardOf(nam))); await flush();
    expect(text(root.querySelector('[data-request-about]')!)).toBe('about Nam');
  });

  it('UX-4: an answer refused is said on the card, which stays open', async () => {
    const { api } = await openRequests({ person: vi.fn(async () => ok(cardOf(lan))), acceptFriend: vi.fn(async () => fail('server', 500)) });
    await tap('lan');
    root.querySelector<HTMLButtonElement>('[data-request-card] [data-action="accept"]')!.click(); await flush();
    expect(api.acceptFriend).toHaveBeenCalledWith('lan');
    expect(root.querySelector('[data-request-card] [role="alert"], [data-request-card] .error')).not.toBeNull();
    expect(root.querySelector('[data-now-friends]')).toBeNull();
  });

  const rowButton = (g: string, action: string) => root.querySelector<HTMLButtonElement>(`[data-incoming="${g}"] [data-action="${action}"]`)!;

  it('UX-4: an answer refused from the list is said in the pane, and the lists are loaded again', async () => {
    const { api } = await openRequests({ acceptFriend: vi.fn(async () => fail('server', 500)) });
    const loaded = (api.friends as ReturnType<typeof vi.fn>).mock.calls.length;
    rowButton('lan', 'accept').click(); await flush();
    expect(root.querySelector('.contacts-pane [role="alert"]')).not.toBeNull();
    expect(api.friends).toHaveBeenCalledTimes(loaded + 1);
  });

  it.each(['accept', 'decline'])('UX-2: two taps on "%s" in the requests list answer once', async (action) => {
    const never = vi.fn(() => new Promise<never>(() => undefined));
    await openRequests({ acceptFriend: never, withdrawFriend: never });
    rowButton('lan', action).click(); rowButton('lan', action).click(); await flush();
    expect(never).toHaveBeenCalledTimes(1);
  });

  it.each([['cancel', 'withdrawFriend'], ['unblock', 'unblock']])('UX-2: two taps on "%s" send it once', async (action, call) => {
    const never = vi.fn(() => new Promise<never>(() => undefined));
    mount({ friends: vi.fn(async () => ok({ friends: [], incoming: [], outgoing: [{ ...lan }] })), blocks: vi.fn(async () => ok([nam])), [call]: never });
    await flush();
    const button = () => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
    button().click(); button().click(); await flush();
    expect(never).toHaveBeenCalledTimes(1);
  });

  it('FRD-10: the notice that they are friends goes after six seconds, and not before', async () => {
    vi.useFakeTimers();
    mount({ friends: vi.fn(async () => ok(lists)), person: vi.fn(async () => ok(cardOf(lan))) });
    await vi.advanceTimersByTimeAsync(0);
    root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await vi.advanceTimersByTimeAsync(0);
    root.querySelector<HTMLButtonElement>('[data-incoming="lan"] [data-action="accept"]')!.click(); await vi.advanceTimersByTimeAsync(0);
    expect(root.querySelector('[data-now-friends]')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5900);
    expect(root.querySelector('[data-now-friends]')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(root.querySelector('[data-now-friends]')).toBeNull();
  });

  it('FRD-10: a later answer\'s notice is not taken away by the first one\'s timer', async () => {
    vi.useFakeTimers();
    mount({ friends: vi.fn(async () => ok(lists)) });
    await vi.advanceTimersByTimeAsync(0);
    root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await vi.advanceTimersByTimeAsync(0);
    root.querySelector<HTMLButtonElement>('[data-incoming="lan"] [data-action="accept"]')!.click(); await vi.advanceTimersByTimeAsync(3000);
    root.querySelector<HTMLButtonElement>('[data-incoming="nam"] [data-action="accept"]')!.click(); await vi.advanceTimersByTimeAsync(4000);
    expect(text(root.querySelector('[data-now-friends]')!)).toContain('Nam');
  });

  it('FRD-2: declining says nothing to the person who declined', async () => {
    const { api } = await openRequests();
    root.querySelector<HTMLButtonElement>('[data-incoming="lan"] [data-action="decline"]')!.click(); await flush();
    expect(api.withdrawFriend).toHaveBeenCalledWith('lan');
    expect(root.querySelector('[data-now-friends]')).toBeNull();
  });

  it('UX-4: unfriending refused is said in words, and the lists are not asked again', async () => {
    const withMinh = { friends: [person('minh', 'Minh')], incoming: [], outgoing: [] };
    const { api } = mount({ friends: vi.fn(async () => ok(withMinh)), unfriend: vi.fn(async () => fail('server', 500)) });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-more="minh"]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-row-actions] [data-unfriend]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click(); await flush();
    expect(api.friends).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[role="alert"], .error')).not.toBeNull();
  });
});
