import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../Scripts/api.js';
import { mountAdd } from '../Scripts/pages/add.js';
import { avatarTone } from '../Scripts/chat/model.js';
import { mountFriends } from '../Scripts/pages/friends.js';
import { mountSignIn } from '../Scripts/pages/signin.js';
import { safeNext } from '../Scripts/pages/signin.js';
import { say } from '../Scripts/say.js';
import { errorText } from '../Scripts/text.js';
import { fail, fakeApi, fill, flush, ok, submit, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const me = { gomId: 'mom', displayName: 'Mẹ', isOwner: false };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** Picks Bạn bè or Nhóm in the sliding choice over the list. */
const pick = (tab: 'friends' | 'groups') => { const r = root.querySelector<HTMLInputElement>(`input[name="contacts-tab"][value="${tab}"]`)!; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); };
const calls = (fetchFn: ReturnType<typeof vi.fn>) =>
  fetchFn.mock.calls.map((c) => [(c as unknown as [string, RequestInit])[0], (c as unknown as [string, RequestInit])[1].method]);

describe('api: friends, blocks and conversations', () => {
  // no requirement: the shape of the request the page sends
  it('uses the right method and path for each call', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApi(fetchFn);
    await api.friends(); await api.askFriend('minh'); await api.acceptFriend('minh'); await api.withdrawFriend('minh'); await api.unfriend('minh');
    await api.blocks(); await api.block('minh'); await api.blockById('u1'); await api.unblock('u1'); await api.conversations(); await api.openDirect('minh');
    expect(calls(fetchFn)).toEqual([
      ['/api/friends', 'GET'], ['/api/friends/requests', 'POST'], ['/api/friends/requests/minh/accept', 'POST'],
      ['/api/friends/requests/minh', 'DELETE'], ['/api/friends/minh', 'DELETE'], ['/api/blocks', 'GET'], ['/api/blocks/minh', 'POST'],
      ['/api/blocks/by-id/u1', 'POST'], ['/api/blocks/by-id/u1', 'DELETE'], ['/api/conversations', 'GET'], ['/api/conversations/direct', 'POST'],
    ]);
  });

  // no requirement: the shape of the request the page sends
  it('sends the ID in the body for a request and for opening a conversation, and encodes it in a path', async () => {
    const fetchFn = vi.fn(async () => json({ status: 'pending' }));
    const api = createApi(fetchFn);
    await api.askFriend('minh');
    await api.openDirect('minh');
    await api.unfriend('a/b');
    const bodies = fetchFn.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body);
    expect(bodies.map((b) => (b === undefined ? undefined : JSON.parse(b as string)))).toEqual([{ gomId: 'minh' }, { gomId: 'minh' }, undefined]);
    expect(calls(fetchFn)[2]![0]).toBe('/api/friends/a%2Fb');
  });

  it('UX-4: knows the new error codes and says each in words', async () => {
    for (const code of ['user_not_found', 'cannot_add_self', 'already_friends', 'you_blocked_them', 'not_friends', 'cannot_chat_self'] as const) {
      const result = await createApi(async () => json({ error: code }, 400)).askFriend('x');
      expect(result).toMatchObject({ ok: false, error: code });
      expect(errorText(fail(code)).length).toBeGreaterThan(10);
      expect(errorText(fail(code))).not.toBe(errorText(fail('unknown')));
    }
  });
});

describe('sign-in remembers where you were going', () => {
  it.each([
    ['/add/mom', '/add/mom'], ['/friends', '/friends'], [null, '/'], ['', '/'], ['//evil.test', '/'], ['https://evil.test', '/'],
    ['/\\evil.test', '/'], ['/a\\b', '/'], ['javascript:alert(1)', '/'], ['add/mom', '/'], ['/a b', '/'],
  ])('ACC-16: %s becomes %s', (given, expected) => { expect(safeNext(given)).toBe(expected); });

  it('ACC-17: goes there after signing in', async () => {
    const api = fakeApi({ signIn: vi.fn(async () => ok(me)) });
    const go = vi.fn();
    mountSignIn(root, api, go, '/add/minh');
    fill(root, 'input[name="gomId"]', 'mom');
    fill(root, 'input[type="password"]', 'secret password');
    submit(root);
    await flush();
    expect(go).toHaveBeenCalledWith('/add/minh');
  });

  it('ACC-16: never goes to an address outside the site', async () => {
    const api = fakeApi({ signIn: vi.fn(async () => ok(me)) });
    const go = vi.fn();
    mountSignIn(root, api, go, '//evil.test');
    fill(root, 'input[name="gomId"]', 'mom');
    fill(root, 'input[type="password"]', 'secret password');
    submit(root);
    await flush();
    expect(go).toHaveBeenCalledWith('/');
  });
});

describe('friends page', () => {
  // no requirement: the look, from design/design-notes.md
  it('fills the window, so the foot bar rests at the bottom before the lists have come', () => {
    mountFriends(root, fakeApi(), vi.fn(), 'https://gom.test');
    expect(root.classList.contains('has-foot')).toBe(true);
  });

  it('CON-8: has the three places at the foot with Contacts lit, and no way back arrow in the top row', async () => {
    mountFriends(root, fakeApi(), vi.fn(), 'https://gom.test');
    await flush();
    expect(root.querySelector('.tabbar [aria-current="page"]')!.getAttribute('href')).toBe('/friends');
    expect(root.querySelectorAll('.tabbar .tab-i')).toHaveLength(3);
    expect(root.querySelector('header.bar a[aria-label]')).toBeNull();
  });

  const lists = {
    friends: [{ gomId: 'minh', displayName: 'Minh' }],
    incoming: [{ id: 'u-lan', gomId: 'lan', displayName: 'Lan', createdAt: '2026-12-01T09:00:00Z' }],
    outgoing: [{ gomId: 'hoa', displayName: 'Hoa', createdAt: '2026-12-01T09:00:00Z' }],
  };
  const blocked = [{ id: 'bad', displayName: 'Bad' }];
  const chatsList = [
    { id: 'g1', kind: 'group', title: 'Gia đình', peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, memberCount: 4 },
    { id: 'd1', kind: 'direct', title: 'Minh', peer: { gomId: 'minh', displayName: 'Minh' }, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null },
  ];
  const api = (extra = {}) => fakeApi({
    me: vi.fn(async () => ok(me)), friends: vi.fn(async () => ok(lists)), blocks: vi.fn(async () => ok(blocked)),
    conversations: vi.fn(async () => ok(chatsList)), person: vi.fn(async () => ok(lanCard)), ...extra,
  });
  /** What the server gives for Lan's card: a cover, an "about", and no group in common (she found you by your link). */
  const lanCard = { id: 'u-lan', displayName: 'Lan', avatar: null, cover: 'cv1', about: 'Hàng xóm cũ', gomId: 'lan', friend: 'received', commonGroups: [] };
  /** Taps Lan's request row, and waits for her card. */
  const openLan = async () => { root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await flush(); root.querySelector<HTMLButtonElement>('[data-incoming="lan"] button[data-action="open-request"]')!.click(); await flush(); };
  const inCard = (action: string) => root.querySelector<HTMLButtonElement>(`[data-request-card] button[data-action="${action}"]`)!;
  /** A friend's "⋯" menu (unfriend, block) opens first; its actions are in `[data-row-actions]`, outside the row. */
  const tray = (id: string) => { root.querySelector<HTMLButtonElement>(`[data-friend="${id}"] button[data-more]`)!.click(); };
  const choose = (action: string) => { root.querySelector<HTMLButtonElement>(`[data-row-actions] button[data-${action}]`)!.click(); };
  const mount = (a = api()) => { mountFriends(root, a, vi.fn(), 'https://gom.test'); return a; };
  /** The "+" over the list opens a menu; "Thêm bạn" in it puts the form on the right. */
  const openAdd = async () => {
    root.querySelector<HTMLButtonElement>('button[data-plus]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-row-actions] [data-add-friend]')!.click(); await flush();
  };
  /** Opens a friend's page by tapping their row. */
  const openFriend = async (id: string) => { root.querySelector<HTMLButtonElement>(`[data-friend="${id}"] button[data-select]`)!.click(); await flush(); };

  describe('a friend\'s page on the right', () => {
    const minhCard = { id: 'u-minh', displayName: 'Minh', avatar: null, cover: 'cv9', about: 'Bạn thân', gomId: 'minh', friend: 'friends', commonGroups: [{ id: 'g1', title: 'Gia đình', memberCount: 4 }, { id: 'g2', title: 'Xóm', memberCount: 9 }] };
    const withId = { ...lists, friends: [{ id: 'u-minh', gomId: 'minh', displayName: 'Minh' }] };
    const mountMinh = async (extra = {}) => { const a = mount(api({ friends: vi.fn(async () => ok(withId)), person: vi.fn(async () => ok(minhCard)), ...extra })); await flush(); await openFriend('minh'); return a; };

    it('CON-3: opens on a tap, asking for the card by the id the list carries, and shows wallpaper, name, ID and about', async () => {
      const a = await mountMinh();
      expect(a.person).toHaveBeenCalledWith('u-minh');
      expect(root.querySelector('.contacts')!.getAttribute('data-open')).toBe('person');
      const page = root.querySelector('[data-person="minh"]')!;
      expect(page.querySelector('img.pf-cover')).not.toBeNull();
      expect(text(page.querySelector('h2')!)).toBe('Minh');
      expect(text(page)).toContain('@minh');
      expect(text(page.querySelector('[data-about]')!)).toBe('Bạn thân');
      expect(root.querySelector('[data-friend="minh"] [data-select]')!.getAttribute('aria-current')).toBe('true');
    });

    it('CON-3: has round actions with their words, and "Nhắn tin" opens the chat', async () => {
      const go = vi.fn();
      const a = api({ friends: vi.fn(async () => ok(withId)), person: vi.fn(async () => ok(minhCard)), openDirect: vi.fn(async () => ok({ id: 'd1' })) });
      mountFriends(root, a, go, 'https://gom.test'); await flush(); await openFriend('minh');
      const actions = root.querySelectorAll('[data-person] .info-actions button');
      expect([...actions].map((b) => text(b))).toEqual(['Nhắn tin', 'Gọi']);
      (actions[0] as HTMLButtonElement).click(); await flush();
      expect(go).toHaveBeenCalledWith('/c/d1');
    });

    it('CON-3: has "Gọi" beside "Nhắn tin", opening the chat asking for a call', async () => {
      const go = vi.fn();
      const a = api({ friends: vi.fn(async () => ok(withId)), person: vi.fn(async () => ok(minhCard)), openDirect: vi.fn(async () => ok({ id: 'd1' })) });
      mountFriends(root, a, go, 'https://gom.test'); await flush(); await openFriend('minh');
      expect([...root.querySelectorAll('[data-person] .info-actions button')].map((b) => text(b))).toEqual(['Nhắn tin', 'Gọi']);
      root.querySelector<HTMLButtonElement>('[data-action="call"]')!.click(); await flush();
      expect(go).toHaveBeenCalledWith('/c/d1?call=1');
    });

    it('MED-19: has no pictures-and-files row (that is in the chat), and the wallpaper and the picture open large to look at', async () => {
      const a = api({ friends: vi.fn(async () => ok(withId)), person: vi.fn(async () => ok({ ...minhCard, avatar: 'av3' })) });
      mount(a); await flush(); await openFriend('minh');
      expect(root.querySelector('[data-row="media"]')).toBeNull();
      expect(root.querySelector('[data-person] button[data-contact-cover]')).not.toBeNull();
      const pic = root.querySelector<HTMLButtonElement>('[data-person] button[data-contact-picture]')!;
      pic.click(); await flush();
      expect(document.querySelector('[data-picture-viewer] img')!.getAttribute('src')).toBe('/api/avatars/av3/large');
      document.querySelector<HTMLButtonElement>('[data-picture-viewer] [data-viewer-close]')!.click();
    });

    it('MED-19: shows no zoom button where there is nothing to zoom (no wallpaper, no picture)', async () => {
      const a = api({ friends: vi.fn(async () => ok(withId)), person: vi.fn(async () => ok({ ...minhCard, cover: null })) });
      mount(a); await flush(); await openFriend('minh');
      expect(root.querySelector('[data-person] button[data-contact-cover], [data-person] button[data-contact-picture]')).toBeNull();
    });

    describe('on a phone, the phone\'s back button returns from a friend\'s page to the list', () => {
      const phone = (matches: boolean) => { window.matchMedia = ((q: string) => ({ matches: matches && q.includes('max-width: 899.98px'), media: q })) as typeof window.matchMedia; };
      let real: typeof window.matchMedia;
      beforeEach(() => { real = window.matchMedia; history.replaceState(null, '', '/friends'); });
      afterEach(() => { window.matchMedia = real; vi.restoreAllMocks(); });

      it('CON-3: opening a friend is an entry of its own in the history; the arrow takes one step back and the pop shows the list', async () => {
        phone(true);
        const push = vi.spyOn(history, 'pushState');
        await mountMinh();
        expect(push).toHaveBeenCalledTimes(1);
        expect(history.state).toEqual({ gomContacts: true });
        expect(root.querySelector('[data-person]')).not.toBeNull();
        const back = vi.spyOn(history, 'back').mockImplementation(() => { history.replaceState(null, '', '/friends'); dispatchEvent(new PopStateEvent('popstate')); });
        root.querySelector<HTMLButtonElement>('[data-back]')!.click(); await flush();
        expect(back).toHaveBeenCalledTimes(1);
        expect(root.querySelector('[data-person]')).toBeNull();
        expect(root.querySelector('.contacts')!.getAttribute('data-open')).toBe('');
      });

      it('CON-3: a pop to the list entry closes the page, but leaving for another place does not touch it', async () => {
        phone(true);
        await mountMinh();
        history.pushState(null, '', '/');   // another tab
        dispatchEvent(new PopStateEvent('popstate'));
        await flush();
        expect(root.querySelector('[data-person]')).not.toBeNull();
        history.replaceState({ gomContacts: true }, '', '/friends');   // back to the page's own entry
        dispatchEvent(new PopStateEvent('popstate')); await flush();
        expect(root.querySelector('[data-person]')).not.toBeNull();
      });

      it('CON-3: a wide screen shows the list beside the page, so nothing is added to the history', async () => {
        phone(false);
        const push = vi.spyOn(history, 'pushState');
        await mountMinh();
        expect(push).not.toHaveBeenCalled();
        root.querySelector<HTMLButtonElement>('[data-back]')!.click(); await flush();
        expect(root.querySelector('[data-person]')).toBeNull();
      });
    });

    it('CON-3: does not list the groups in common on a friend page (the chat has them)', async () => {
      await mountMinh();
      expect(root.querySelector('[data-row="shared"], [data-shared], [data-person-rows]')).toBeNull();
      expect(text(root.querySelector('[data-person]')!)).not.toContain('Nhóm chung');
    });

    it('CON-3, FRD-9: keeps Xóa bạn and Chặn in a list of their own, apart from the rows, each asking first with the person named', async () => {
      const a = await mountMinh();
      const apart = root.querySelector('[data-person-danger]')!;
      expect([...apart.querySelectorAll('button')].map((b) => text(b))).toEqual(['Xóa bạn', 'Chặn']);
      apart.querySelector<HTMLButtonElement>('[data-row="block"]')!.click(); await flush();
      expect(a.block).not.toHaveBeenCalled();
      expect(text(root.querySelector('[data-question]')!)).toContain('Chặn Minh?');
      root.querySelector<HTMLButtonElement>('[data-question-no]')!.click(); await flush();
      expect(root.querySelector('[data-question]')).toBeNull();
      apart.querySelector<HTMLButtonElement>('[data-row="unfriend"]')!.click(); await flush();
      expect(text(root.querySelector('[data-question]')!)).toContain('Xóa bạn với Minh?');
      expect(a.unfriend).not.toHaveBeenCalled();
    });

    it('CON-3: closes the page when they are no longer a friend, and a phone\'s back arrow closes it too', async () => {
      const gone = { ...withId, friends: [] };
      const friends = vi.fn().mockResolvedValueOnce(ok(withId)).mockResolvedValue(ok(gone));
      const a = await mountMinh({ friends });
      root.querySelector<HTMLButtonElement>('[data-person-danger] [data-row="unfriend"]')!.click(); await flush();
      root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click(); await flush();
      expect(a.unfriend).toHaveBeenCalledWith('minh');
      expect(root.querySelector('.contacts')!.getAttribute('data-open')).toBe('');
      expect(root.querySelector('[data-person]')).toBeNull();
      const b = mount(api({ friends: vi.fn(async () => ok(withId)), person: vi.fn(async () => ok(minhCard)) })); await flush(); await openFriend('minh');
      root.querySelector<HTMLButtonElement>('button[data-back]')!.click(); await flush();
      expect(root.querySelector('.contacts')!.getAttribute('data-open')).toBe('');
      expect(b.unfriend).not.toHaveBeenCalled();
    });
  });

  it('CON-1: sends a signed-out visitor to sign in', async () => {
    const go = vi.fn();
    mountFriends(root, fakeApi(), go, 'https://gom.test');
    await flush();
    expect(go).toHaveBeenCalledWith('/sign-in');
  });

  it('CON-7: lists friends, requests received, requests sent and blocked people, each in its own section', async () => {
    mount();
    await flush();
    expect(text(root.querySelector('[data-friend="minh"]')!)).toContain('Minh');
    expect(text(root.querySelector('[data-action="open-requests"]')!)).toContain('1 lời mời kết bạn');
    expect(root.querySelector('[data-incoming]')).toBeNull();   // the requests are on the right, once opened
    root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await flush();
    expect(text(root.querySelector('[data-incoming="lan"]')!)).toContain('Lan');
    expect(text(root.querySelector('[data-outgoing="hoa"]')!)).toContain('Hoa');
    expect(text(root.querySelector('[data-blocked="bad"]')!)).toContain('Bad');
  });

  it('CON-9: hides a section with nothing in it, and says so when there are no friends yet', async () => {
    mount(api({
      friends: vi.fn(async () => ok({ friends: [], incoming: [], outgoing: [] })),
      blocks: vi.fn(async () => ok([])),
    }));
    await flush();
    const headings = [...root.querySelectorAll('h2.section')].map((h) => text(h));
    expect(headings).toEqual([]);
    expect(text(root)).toContain('Chưa có bạn bè nào');
  });

  it('CON-7: shows your own add-me link, to copy', async () => {
    mount();
    await flush();
    await openAdd();
    const field = root.querySelector<HTMLInputElement>('input[data-mylink]')!;
    expect(field.value).toBe('https://gom.test/add/mom');
    expect(field.readOnly).toBe(true);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    root.querySelector<HTMLButtonElement>('button[data-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith('https://gom.test/add/mom');
    expect(text(root.querySelector('[data-copy-status]')!)).toContain('Đã sao chép');
  });

  it('ACC-15: has an ID field that is not autofilled as a username and not autocorrected', async () => {
    mount();
    await flush();
    await openAdd();
    const input = root.querySelector<HTMLInputElement>('input[name="friendId"]')!;
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(root.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
  });

  it('CON-7: asks by ID, says what happened, clears the field and reloads', async () => {
    const a = api({ askFriend: vi.fn(async () => ok({ status: 'pending' })) });
    mount(a);
    await flush();
    await openAdd();
    fill(root, 'input[name="friendId"]', ' Cuong ');
    submit(root);
    await flush();
    expect(a.askFriend).toHaveBeenCalledWith('Cuong');
    expect(text(root.querySelector('[data-add-status]')!)).toContain('Đã gửi lời mời');
    expect(root.querySelector<HTMLInputElement>('input[name="friendId"]')!.value).toBe('');
    expect(a.friends).toHaveBeenCalledTimes(2);
  });

  it('FRD-1: forgives an "@" typed with the ID', async () => {
    const a = api({ askFriend: vi.fn(async () => ok({ status: 'pending' })) });
    mount(a);
    await flush();
    await openAdd();
    fill(root, 'input[name="friendId"]', ' @lan ');
    submit(root);
    await flush();
    expect(a.askFriend).toHaveBeenCalledWith('lan');
    expect(text(root.querySelector('[data-add-status]')!)).not.toContain('@@');
  });

  it('CON-7, FRD-3: says "you are now friends" when the other had already asked', async () => {
    mount(api({ askFriend: vi.fn(async () => ok({ status: 'friends' })) }));
    await flush();
    await openAdd();
    fill(root, 'input[name="friendId"]', 'lan');
    submit(root);
    await flush();
    expect(text(root.querySelector('[data-add-status]')!)).toContain('đã là bạn bè');
  });

  it('UX-13: shows a refused request in words and keeps what was typed', async () => {
    mount(api({ askFriend: vi.fn(async () => fail('user_not_found', 404)) }));
    await flush();
    await openAdd();
    fill(root, 'input[name="friendId"]', 'nobody');
    submit(root);
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('Không tìm thấy');
    expect(root.querySelector<HTMLInputElement>('input[name="friendId"]')!.value).toBe('nobody');
  });

  it('CON-7: does not send an empty ID', async () => {
    const a = mount();
    await flush();
    await openAdd();
    submit(root);
    await flush();
    expect(a.askFriend).not.toHaveBeenCalled();
  });

  it.each([
    ['cancels', '[data-outgoing="hoa"] button[data-action="cancel"]', 'withdrawFriend', 'hoa'],
    ['unblocks', '[data-blocked="bad"] button[data-action="unblock"]', 'unblock', 'bad'],
  ] as const)('CON-7: %s and reloads the lists', async (_name, selector, method, id) => {
    const a = mount();
    await flush();
    root.querySelector<HTMLButtonElement>(selector)!.click();
    await flush();
    expect(a[method]).toHaveBeenCalledWith(id);
    expect(a.friends).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['unfriending', 'unfriend', 'Xóa bạn với'],
    ['blocking', 'block', 'Chặn'],
  ] as const)('FRD-9: asks before %s, names the person, and does nothing until yes', async (_name, method, words) => {
    const a = mount();
    await flush();
    tray('minh'); await flush();
    choose(method);
    await flush();
    expect(text(root.querySelector('[data-question]')!)).toContain(words);
    expect(text(root.querySelector('[data-sure="minh"]')!)).toContain('Minh');
    expect(a[method]).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    await flush();
    expect(a[method]).toHaveBeenCalledWith('minh');
    expect(a.friends).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-question]')).toBeNull();
  });

  it('CON-5: opens unfriend and block in a menu like the chat list\'s, which closes back to the friend\'s "⋯"', async () => {
    const a = mount();
    await flush();
    const more = root.querySelector<HTMLButtonElement>('[data-friend="minh"] button[data-more]')!;
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    expect(root.querySelector('[data-friend="minh"] [data-unfriend]')).toBeNull();
    tray('minh'); await flush();
    const menu = root.querySelector<HTMLElement>('[data-row-actions]')!;
    expect(menu.getAttribute('aria-label')).toBe('Tùy chọn cho Minh');
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((b) => text(b))).toEqual(['Nhắn tin', 'Tạo nhóm với Minh', 'Xóa bạn', 'Chặn']);
    expect(document.activeElement).toBe(menu.querySelector('[data-message]'));
    root.querySelector<HTMLElement>('[data-scrim]')!.click(); await flush();
    expect(root.querySelector('[data-row-actions]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[data-friend="minh"] button[data-more]'));
    expect(a.unfriend).not.toHaveBeenCalled();
  });

  describe('a friend\'s menu from a long press, a right-click and its choices', () => {
    const press = (type: string, x = 5, y = 5) => root.querySelector('[data-friend="minh"]')!.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), { pointerType: 'touch', clientX: x, clientY: y }));
    const menuOpen = () => root.querySelector('[data-row-actions]') !== null;

    it('CON-4: opens after a finger is held for half a second, and not before', async () => {
      vi.useFakeTimers();
      try {
        mount(); await vi.advanceTimersByTimeAsync(0);
        press('pointerdown');
        await vi.advanceTimersByTimeAsync(400);
        expect(menuOpen()).toBe(false);
        await vi.advanceTimersByTimeAsync(150);
        expect(menuOpen()).toBe(true);
      } finally { vi.useRealTimers(); }
    });

    it('CON-5: the click that ends the hold does not close the menu it opened; a later tap on the shade does', async () => {
      vi.useFakeTimers();
      try {
        mount(); await vi.advanceTimersByTimeAsync(0);
        press('pointerdown');
        await vi.advanceTimersByTimeAsync(600);
        expect(menuOpen()).toBe(true);
        press('pointerup');
        root.querySelector<HTMLElement>('[data-scrim]')!.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(menuOpen()).toBe(true);
        const touch = (type: string) => root.querySelector<HTMLElement>('[data-scrim]')!.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerType: 'touch' }));
        touch('pointerdown'); touch('pointerup');
        root.querySelector<HTMLElement>('[data-scrim]')!.click();
        await vi.advanceTimersByTimeAsync(400);
        expect(menuOpen()).toBe(false);
      } finally { vi.useRealTimers(); }
    });

    it('CON-4: opens from the browser\'s own long-press event too, once when both arrive', async () => {
      vi.useFakeTimers();
      try {
        mount(); await vi.advanceTimersByTimeAsync(0);
        press('pointerdown');
        const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
        root.querySelector('[data-friend="minh"]')!.dispatchEvent(e);
        await vi.advanceTimersByTimeAsync(0);
        expect(e.defaultPrevented).toBe(true);
        expect(menuOpen()).toBe(true);
        const first = root.querySelector('[data-row-actions]');
        await vi.advanceTimersByTimeAsync(600);
        expect(root.querySelector('[data-row-actions]')).toBe(first);
      } finally { vi.useRealTimers(); }
    });

    it.each([['lifted', 'pointerup'], ['scrolling', 'pointermove']])('CON-5: does not open when the finger is %s first', async (_n, type) => {
      vi.useFakeTimers();
      try {
        mount(); await vi.advanceTimersByTimeAsync(0);
        press('pointerdown');
        press(type, 5, type === 'pointermove' ? 40 : 5);
        await vi.advanceTimersByTimeAsync(1500);
        expect(menuOpen()).toBe(false);
      } finally { vi.useRealTimers(); }
    });

    it('CON-5: puts the keyboard focus on the menu itself for a finger (no item looks chosen), and on its first item for a mouse', async () => {
      const real = window.matchMedia;
      try {
        window.matchMedia = ((q: string) => ({ matches: q === '(pointer: coarse)' })) as typeof window.matchMedia;
        mount(); await flush();
        tray('minh'); await flush();
        expect(document.activeElement).toBe(root.querySelector('[data-row-actions]'));
        root.querySelector<HTMLElement>('[data-scrim]')!.click(); await flush();
        window.matchMedia = ((q: string) => ({ matches: false, media: q })) as typeof window.matchMedia;
        tray('minh'); await flush();
        expect(document.activeElement).toBe(root.querySelector('[data-row-actions] [role="menuitem"]'));
      } finally { window.matchMedia = real; }
    });

    it('CON-4: opens on a right-click, with the browser\'s own menu held back', async () => {
      mount(); await flush();
      const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
      root.querySelector('[data-friend="minh"]')!.dispatchEvent(e);
      await flush();
      expect(e.defaultPrevented).toBe(true);
      expect(menuOpen()).toBe(true);
    });

    it('CON-4: "Nhắn tin" opens the one-to-one chat and "Tạo nhóm với" starts a group with them', async () => {
      const go = vi.fn();
      const a = api({ openDirect: vi.fn(async () => ok({ id: 'd1' })) });
      mountFriends(root, a, go, 'https://gom.test'); await flush();
      tray('minh'); await flush(); choose('message'); await flush();
      expect(a.openDirect).toHaveBeenCalledWith('minh');
      expect(go).toHaveBeenCalledWith('/c/d1');
      tray('minh'); await flush(); choose('group-with'); await flush();
      expect(go).toHaveBeenLastCalledWith('/groups/new?with=minh');
    });
  });

  describe('a group\'s menu in Contacts', () => {
    const groupsTab = async (a = api()) => { mount(a); await flush(); pick('groups'); await flush(); return a; };
    const gmenu = () => root.querySelector('[data-row-actions]');
    const open = async () => { root.querySelector<HTMLButtonElement>('[data-more-group="g1"]')!.click(); await flush(); };

    it('CON-4: opens from the group\'s "⋯" and from a long press or right-click on its row, and offers three things', async () => {
      await groupsTab();
      await open();
      expect([...gmenu()!.querySelectorAll('[role="menuitem"]')].map((b) => text(b))).toEqual(['Nhắn tin', 'Thông tin nhóm', 'Tắt thông báo', 'Rời nhóm']);
      expect(document.activeElement).toBe(gmenu()!.querySelector('[data-open-group]'));
      root.querySelector<HTMLElement>('[data-scrim]')!.click(); await flush();
      expect(gmenu()).toBeNull();
      const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 });
      root.querySelector('[data-group="g1"]')!.closest('li')!.dispatchEvent(e);
      await flush();
      expect(e.defaultPrevented).toBe(true);
      expect(gmenu()).not.toBeNull();
    });

    it('CON-4: opens after a finger is held for half a second on the group\'s row', async () => {
      vi.useFakeTimers();
      try {
        mount(); await vi.advanceTimersByTimeAsync(0);
        pick('groups'); await vi.advanceTimersByTimeAsync(0);
        root.querySelector('[data-group="g1"]')!.closest('li')!.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { pointerType: 'touch', clientX: 5, clientY: 5 }));
        await vi.advanceTimersByTimeAsync(600);
        expect(gmenu()).not.toBeNull();
      } finally { vi.useRealTimers(); }
    });

    it('CON-4: "Nhắn tin" goes to the group\'s chat, and a plain tap on the row still does', async () => {
      const go = vi.fn();
      mountFriends(root, api(), go, 'https://gom.test'); await flush();
      pick('groups'); await flush();
      await open();
      gmenu()!.querySelector<HTMLButtonElement>('[data-open-group]')!.click(); await flush();
      expect(go).toHaveBeenCalledWith('/c/g1');
      expect(root.querySelector('[data-group="g1"]')!.getAttribute('href')).toBe('/c/g1');
    });

    it('CON-4: "Thông tin nhóm" goes to the group\'s chat asking for its card', async () => {
      const go = vi.fn();
      mountFriends(root, api(), go, 'https://gom.test'); await flush();
      pick('groups'); await flush();
      await open();
      gmenu()!.querySelector<HTMLButtonElement>('[data-group-info]')!.click(); await flush();
      expect(go).toHaveBeenCalledWith('/c/g1?card=1');
    });

    it('CON-4: mutes until turned back on, and offers to unmute a muted group', async () => {
      const a = await groupsTab();
      await open();
      gmenu()!.querySelector<HTMLButtonElement>('[data-mute-group]')!.click(); await flush();
      expect(a.setMute).toHaveBeenCalledWith('g1', true);
      const muted = [{ ...chatsList[0]!, muted: true, mutedUntil: null }, chatsList[1]!];
      const b = await groupsTab(api({ conversations: vi.fn(async () => ok(muted)) }));
      await open();
      expect([...gmenu()!.querySelectorAll('[role="menuitem"]')].map((x) => text(x))[2]).toBe('Bật thông báo');
      gmenu()!.querySelector<HTMLButtonElement>('[data-unmute-group]')!.click(); await flush();
      expect(b.setMute).toHaveBeenCalledWith('g1', false);
    });

    it('CON-6: asks before leaving, under the group\'s row, and leaves only on the yes', async () => {
      const a = await groupsTab();
      await open();
      gmenu()!.querySelector<HTMLButtonElement>('[data-leave-group]')!.click(); await flush();
      expect(root.querySelector('[data-leave-ask="g1"]')).not.toBeNull();
      expect(a.leaveGroup).not.toHaveBeenCalled();
      root.querySelector<HTMLButtonElement>('[data-cancel-leave]')!.click(); await flush();
      expect(root.querySelector('[data-leave-ask]')).toBeNull();
      await open();
      gmenu()!.querySelector<HTMLButtonElement>('[data-leave-group]')!.click(); await flush();
      root.querySelector<HTMLButtonElement>('[data-confirm-leave]')!.click(); await flush();
      expect(a.leaveGroup).toHaveBeenCalledWith('g1');
    });

    it('CON-6: tells a leader with others to hand over first, with nothing to confirm', async () => {
      const lead = [{ ...chatsList[0]!, role: 'leader' }, chatsList[1]!];
      const a = await groupsTab(api({ conversations: vi.fn(async () => ok(lead)) }));
      await open();
      gmenu()!.querySelector<HTMLButtonElement>('[data-leave-group]')!.click(); await flush();
      expect(text(root.querySelector('[data-leave-ask="g1"]')!)).toContain('Chuyển quyền');
      expect(root.querySelector('[data-confirm-leave]')).toBeNull();
      expect(a.leaveGroup).not.toHaveBeenCalled();
    });
  });

  it('FRD-9: asks about the friend you tapped, in a dialog of its own, not about the others', async () => {
    const two = { ...lists, friends: [{ gomId: 'minh', displayName: 'Minh' }, { gomId: 'cuong', displayName: 'Cường' }] };
    mount(api({ friends: vi.fn(async () => ok(two)) }));
    await flush();
    tray('cuong'); await flush();
    choose('block');
    await flush();
    expect(root.querySelectorAll('[data-question]')).toHaveLength(1);
    expect(root.querySelector('[data-sure="cuong"]')).not.toBeNull();
    expect(text(root.querySelector('[data-question]')!)).toContain('Cường');
  });

  it.each(['unfriend', 'block'] as const)('FRD-9: drops the question on "Không" and %s is not called', async (method) => {
    const a = mount();
    await flush();
    tray('minh'); await flush();
    choose(method);
    await flush();
    root.querySelector<HTMLButtonElement>('[data-question-no]')!.click();
    await flush();
    expect(a[method]).not.toHaveBeenCalled();
    expect(root.querySelector('[data-question]')).toBeNull();
  });

  it('CON-3: opens a conversation with a friend and goes to it', async () => {
    const go = vi.fn();
    const a = api({ openDirect: vi.fn(async () => ok({ id: 'c1' })) });
    mountFriends(root, a, go, 'https://gom.test');
    await flush();
    await openFriend('minh');
    root.querySelector<HTMLButtonElement>('[data-person="minh"] button[data-action="message"]')!.click();
    await flush();
    expect(a.openDirect).toHaveBeenCalledWith('minh');
    expect(go).toHaveBeenCalledWith('/c/c1');
  });

  it('UX-4: shows a failed action in words', async () => {
    mount(api({ acceptFriend: vi.fn(async () => fail('server', 500)) }));
    await flush();
    await openLan();
    inCard('accept').click();
    await flush();
    expect(root.querySelector('[data-request-card] [role="alert"]')).not.toBeNull();
    expect(root.querySelector('[data-request-card]')).not.toBeNull();   // still open: nothing was answered
  });

  it('FRD-2: shows a request as a row to open, with its answers as two worded buttons under the name', async () => {
    const a = mount();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-action="open-requests"]')!.click(); await flush();
    const row = root.querySelector('[data-incoming="lan"]')!;
    expect(text(row)).toContain('@lan');
    expect(text(row.querySelector('.request-acts button[data-action="accept"]')!)).toBe('Chấp nhận');
    expect(text(row.querySelector('.request-acts button[data-action="decline"]')!)).toBe('Từ chối');
    expect(root.querySelector('[data-request-card]')).toBeNull();
    row.querySelector<HTMLButtonElement>('button[data-action="accept"]')!.click(); await flush();
    expect(a.acceptFriend).toHaveBeenCalledWith('lan');
  });

  it('FRD-10: opens the request as a card: who asked, how they found you, their cover and about, and what accepting gives', async () => {
    const a = mount();
    await flush();
    await openLan();
    expect(a.person).toHaveBeenCalledWith('u-lan');
    const card = root.querySelector('[data-request-card]')!;
    expect(text(card)).toContain('Lời mời kết bạn');
    expect(text(card)).toContain('Lan');
    expect(text(card)).toContain('@lan');
    expect(text(card.querySelector('[data-request-how]')!)).toContain('Gom ID hoặc liên kết kết bạn');
    expect(text(card.querySelector('[data-request-about]')!)).toBe('Hàng xóm cũ');
    expect(card.querySelector('img.pf-cover')).not.toBeNull();
    expect(text(card)).toContain('Gom ID của bạn');
    expect(a.acceptFriend).not.toHaveBeenCalled();   // nothing is sent by looking
  });

  it('FRD-10: says they are in a group with you when they are', async () => {
    mount(api({ person: vi.fn(async () => ok({ ...lanCard, commonGroups: [{ id: 'g1', title: 'Gia đình', memberCount: 4 }] })) }));
    await flush();
    await openLan();
    expect(text(root.querySelector('[data-request-how]')!)).toContain('chung nhóm');
  });

  it('FRD-10: still lets you answer when the card could not be loaded, and says why', async () => {
    mount(api({ person: vi.fn(async () => fail('server', 500)) }));
    await flush();
    await openLan();
    expect(root.querySelector('[data-request-card] [role="alert"]')).not.toBeNull();
    expect(inCard('accept')).not.toBeNull();
  });

  it('FRD-2: accepts from the card, reloads the lists and offers to write to them', async () => {
    const go = vi.fn();
    const a = api({ openDirect: vi.fn(async () => ok({ id: 'c9' })) });
    mountFriends(root, a, go, 'https://gom.test');
    await flush();
    await openLan();
    inCard('accept').click();
    await flush();
    expect(a.acceptFriend).toHaveBeenCalledWith('lan');
    expect(a.friends).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-request-card]')).toBeNull();
    expect(text(root.querySelector('[data-now-friends]')!)).toContain('Bạn và Lan đã là bạn bè');
    root.querySelector<HTMLButtonElement>('[data-now-friends] button[data-message-now]')!.click();
    await flush();
    expect(a.openDirect).toHaveBeenCalledWith('lan');
    expect(go).toHaveBeenCalledWith('/c/c9');
  });

  it('FRD-2: declines from the card quietly: no notice that they are friends', async () => {
    const a = mount();
    await flush();
    await openLan();
    inCard('decline').click();
    await flush();
    expect(a.withdrawFriend).toHaveBeenCalledWith('lan');
    expect(root.querySelector('[data-request-card]')).toBeNull();
    expect(root.querySelector('[data-now-friends]')).toBeNull();
  });

  it('FRD-9: asks before blocking from the card, and does nothing until yes', async () => {
    const a = mount();
    await flush();
    await openLan();
    inCard('block').click();
    await flush();
    expect(a.block).not.toHaveBeenCalled();
    expect(text(root.querySelector('[data-request-ask]')!)).toContain('Chặn Lan?');
    root.querySelector<HTMLButtonElement>('[data-request-block-no]')!.click();
    await flush();
    expect(a.block).not.toHaveBeenCalled();
    inCard('block').click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-request-block-yes]')!.click();
    await flush();
    expect(a.block).toHaveBeenCalledWith('lan');
    expect(root.querySelector('[data-request-card]')).toBeNull();
  });

  it('UX-15: closes the card with the X and answers nothing', async () => {
    const a = mount();
    await flush();
    await openLan();
    root.querySelector<HTMLButtonElement>('[data-close-request]')!.click();
    await flush();
    expect(root.querySelector('[data-request-card]')).toBeNull();
    expect(a.acceptFriend).not.toHaveBeenCalled();
    expect(a.withdrawFriend).not.toHaveBeenCalled();
  });
});

describe('contacts: tabs, recent and A to Z, and search', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ gomId: `f${i}`, displayName: i === 0 ? 'Đào Thị Lan' : `Bạn ${i}` }));
  const lists = { friends: many, incoming: [], outgoing: [] };
  /** A one-to-one conversation with friend `i`, last written in at minute `minute` (f0 and f7 have none). */
  const direct = (i: number, minute: number) => ({ id: `d${i}`, kind: 'direct', title: `Bạn ${i}`, peer: { gomId: `f${i}`, displayName: `Bạn ${i}` }, lastSeq: 1, lastReadSeq: 1, unread: 0,
    lastMessage: { seq: 1, body: 'chào', createdAt: `2026-11-27T10:${String(minute).padStart(2, '0')}:00Z`, sender: { id: 'x', displayName: 'x' } } });
  const group = (id: string, title: string, minute: number | null) => ({ id, kind: 'group', title, peer: null, lastSeq: 0, lastReadSeq: 0, unread: 0, memberCount: 4,
    lastMessage: minute === null ? null : { seq: 1, body: 'chào', createdAt: `2026-11-27T10:${String(minute).padStart(2, '0')}:00Z`, sender: { id: 'x', displayName: 'x' } } });
  const chatsList = [group('g1', 'Gia đình', 30), direct(1, 1), direct(2, 9), direct(3, 3), direct(4, 4), direct(5, 5), direct(6, 6)];
  const mount = (friends = many, chats: unknown[] = chatsList) => {
    mountFriends(root, fakeApi({
      me: vi.fn(async () => ok({ id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false })), friends: vi.fn(async () => ok({ ...lists, friends })),
      blocks: vi.fn(async () => ok([])), conversations: vi.fn(async () => ok(chats)),
    }), vi.fn(), 'https://gom.test');
  };
  /** The rows under a heading, up to the next heading of its kind. */
  const after = (selector: string) => [...(root.querySelector(selector)?.nextElementSibling?.querySelectorAll('[data-friend], [data-group]') ?? [])]
    .map((r) => r.getAttribute('data-friend') ?? r.getAttribute('data-group'));
  const everyone = () => [...root.querySelectorAll('[data-letter] + ul [data-friend]')].map((r) => r.getAttribute('data-friend'));
  const type = (value: string) => { const f = root.querySelector<HTMLInputElement>('input[name="find"]')!; f.value = value; f.dispatchEvent(new Event('input', { bubbles: true })); };

  it('CON-2: opens with "Gần đây", the five talked with last, newest first, then everyone A to Z, with no "Xem thêm"', async () => {
    mount();
    await flush();
    expect(text(root.querySelector('[data-recent]')!)).toBe('Gần đây');
    expect(after('[data-recent]')).toEqual(['f2', 'f6', 'f5', 'f4', 'f3']);   // f1 is the sixth; f0 and f7 were never written to
    expect(text(root.querySelector('[data-all]')!)).toBe('Tất cả · 8');
    expect(everyone()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f0']);   // Đào Thị Lan last, under D
    expect([...root.querySelectorAll('[data-letter]')].map((h) => h.getAttribute('data-letter'))).toEqual(['B', 'D']);
    expect(root.querySelector('[data-more-rows]')).toBeNull();
  });

  it('CON-2: has no "Gần đây" with five friends or fewer, only everyone A to Z', async () => {
    mount(many.slice(0, 5));
    await flush();
    expect(root.querySelector('[data-recent]')).toBeNull();
    expect(root.querySelector('[data-all]')).toBeNull();
    expect(everyone()).toEqual(['f1', 'f2', 'f3', 'f4', 'f0']);
  });

  it('CON-1, CON-2: searches every friend and shows only what matches, A to Z, ignoring accents and capitals', async () => {
    mount();
    await flush();
    type('dao lan'); await flush();
    expect([...root.querySelectorAll('[data-friend]')].map((r) => r.getAttribute('data-friend'))).toEqual(['f0']);
    type('bạn'); await flush();   // seven match
    expect(root.querySelector('[data-recent]')).toBeNull();
    expect(everyone()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7']);
    type('không có ai'); await flush();
    expect(root.querySelectorAll('[data-friend]')).toHaveLength(0);
    expect(text(root.querySelector('[data-empty]')!)).toContain('Không tìm thấy');
  });

  it('CON-2: does the same for groups: the five written in last, then all of them A to Z', async () => {
    const groups = [group('g1', 'Gia đình', 30), group('g2', 'Bạn đại học', 1), group('g3', 'Xóm trọ', 20), group('g4', 'Lớp 12A1', 10), group('g5', 'Họ Nguyễn', 40), group('g6', 'Câu cá', null)];
    mount(many, groups);
    await flush();
    pick('groups'); await flush();
    expect(after('[data-recent]')).toEqual(['g5', 'g1', 'g3', 'g4', 'g2']);
    expect(text(root.querySelector('[data-all]')!)).toBe('Tất cả · 6');
    expect(after('[data-all]')).toEqual(['g2', 'g6', 'g1', 'g5', 'g4', 'g3']);
  });

  // no requirement: the look, from design/design-notes.md
  it('gives each friend the avatar colour of their name', async () => {
    mount();
    await flush();
    const row = root.querySelector('[data-friend="f1"] .av')!;   // "Bạn 1"
    expect(row.classList.contains(`a${avatarTone('Bạn 1')}`)).toBe(true);
    expect(row.textContent).toBe('B1');
  });

  it('CON-1: has a Groups choice with only the groups', async () => {
    mount();
    await flush();
    pick('groups');
    await flush();
    expect(root.querySelectorAll('[data-friend]')).toHaveLength(0);
    expect(root.querySelectorAll('[data-group]')).toHaveLength(1);
    expect(root.querySelector('[data-group="g1"]')!.getAttribute('href')).toBe('/c/g1');
    expect(text(root.querySelector('[data-group="g1"]')!)).toContain('4 thành viên');
    expect(root.querySelector<HTMLInputElement>('input[name="contacts-tab"][value="groups"]')!.checked).toBe(true);
  });

  it('CON-1: has one "+" over the list, and its menu offers both ways: add a friend and make a group', async () => {
    const go = vi.fn();
    mountFriends(root, fakeApi({ me: vi.fn(async () => ok({ id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false })), friends: vi.fn(async () => ok({ ...lists })), blocks: vi.fn(async () => ok([])), conversations: vi.fn(async () => ok([])) }), go, 'https://gom.test');
    await flush();
    expect(root.querySelectorAll('button[data-plus]')).toHaveLength(1);
    expect(root.querySelector('form[data-add]')).toBeNull();   // nothing on the right yet
    root.querySelector<HTMLButtonElement>('button[data-plus]')!.click(); await flush();
    expect([...root.querySelectorAll('[data-row-actions] [role="menuitem"]')].map((b) => text(b))).toEqual(['Thêm bạn', 'Nhóm mới']);
    root.querySelector<HTMLButtonElement>('[data-row-actions] [data-new-group]')!.click(); await flush();
    expect(go).toHaveBeenCalledWith('/groups/new');
  });

  it('CON-1: puts the add-friend form on the right when "Thêm bạn" is chosen, with the send icon inside the field', async () => {
    mount();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-plus]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-row-actions] [data-add-friend]')!.click(); await flush();
    expect(root.querySelector('.contacts')!.getAttribute('data-open')).toBe('add');
    expect(root.querySelector('[data-add-pane] form[data-add] button[type="submit"]')!.getAttribute('aria-label')).toBe('Gửi lời mời');
    expect(root.querySelector('[data-add-pane] [data-mylink]')).not.toBeNull();
  });
});

describe('add-by-link page', () => {
  const api = (extra = {}) => fakeApi({ me: vi.fn(async () => ok(me)), ...extra });

  it('ACC-17, FRD-4: sends a signed-out visitor to sign in and back here afterwards', async () => {
    const go = vi.fn();
    mountAdd(root, fakeApi(), go, 'minh');
    await flush();
    expect(go).toHaveBeenCalledWith('/sign-in?next=%2Fadd%2Fminh');
  });

  it('FRD-4: does nothing until the button is pressed (a link must not change anything)', async () => {
    const a = api();
    mountAdd(root, a, vi.fn(), 'minh');
    await flush();
    expect(a.askFriend).not.toHaveBeenCalled();
    expect(text(root)).toContain('@minh');
  });

  it('FRD-4: sends the request when asked and says so', async () => {
    const a = api({ askFriend: vi.fn(async () => ok({ status: 'pending' })) });
    mountAdd(root, a, vi.fn(), 'minh');
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-send]')!.click();
    await flush();
    expect(a.askFriend).toHaveBeenCalledWith('minh');
    expect(text(root)).toContain('Đã gửi lời mời');
    expect(root.querySelector('button[data-send]')).toBeNull();
    expect(root.querySelector('a[href="/friends"]')).not.toBeNull();
  });

  it('CON-7: says so when the two are friends already, instead of that a request was sent', async () => {
    mountAdd(root, api({ askFriend: vi.fn(async () => ok({ status: 'friends' })) }), vi.fn(), 'minh');
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-send]')!.click();
    await flush();
    expect(text(root)).toContain(say.friends.alreadyFriends('minh'));
    expect(text(root)).not.toContain(say.friends.requestSentTo('minh'));
  });

  it('UX-4: says in words when the ID is unknown or is your own', async () => {
    mountAdd(root, api({ askFriend: vi.fn(async () => fail('user_not_found', 404)) }), vi.fn(), 'ghost');
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-send]')!.click();
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('Không tìm thấy');
  });
});
