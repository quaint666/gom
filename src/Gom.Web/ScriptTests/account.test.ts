import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFriends } from '../Scripts/pages/friends.js';
import { noConnection$ } from '../Scripts/view/offline.js';
import { createApi } from '../Scripts/api.js';
import { mountOwner } from '../Scripts/pages/owner.js';
import { mountSettings } from '../Scripts/pages/settings.js';
import { errorText } from '../Scripts/text.js';
import { fail, fakeApi, fill, flush, ok, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const me = { gomId: 'mom', displayName: 'Mẹ', isOwner: false };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('api: own account and members', () => {
  it('ACC-4: changes the nickname with PATCH /api/me', async () => {
    const fetchFn = vi.fn(async () => json({ ...me, displayName: 'Chị Hai' }));
    const result = await createApi(fetchFn).setNickname('Chị Hai');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method, JSON.parse(init.body as string)]).toEqual(['/api/me', 'PATCH', { displayName: 'Chị Hai' }]);
    expect(result.ok).toBe(true);
  });

  it('ACC-21: changes the password with PUT /api/me/password and reads a 204', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await createApi(fetchFn).changePassword('old one', 'new one');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method, JSON.parse(init.body as string)]).toEqual(['/api/me/password', 'PUT', { current: 'old one', password: 'new one' }]);
    expect(result).toEqual({ ok: true, data: undefined });
  });

  // no requirement: the reading of the server's error codes
  it('knows the new error codes', async () => {
    expect(await createApi(async () => json({ error: 'wrong_password' }, 400)).changePassword('a', 'b')).toMatchObject({ error: 'wrong_password' });
    expect(await createApi(async () => json({ error: 'cannot_disable_owner' }, 400)).disableMember('boss')).toMatchObject({ error: 'cannot_disable_owner' });
  });

  it('ACC-12: disables and enables a member with POST', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApi(fetchFn);
    await api.disableMember('minh');
    await api.enableMember('minh');
    expect(fetchFn.mock.calls.map((c) => [(c as unknown as [string, RequestInit])[0], (c as unknown as [string, RequestInit])[1].method]))
      .toEqual([['/api/users/minh/disable', 'POST'], ['/api/users/minh/enable', 'POST']]);
  });

  it('UX-4: says in words what a wrong password and a protected owner mean', () => {
    expect(errorText(fail('wrong_password'))).toContain('Mật khẩu hiện tại');
    expect(errorText(fail('cannot_disable_owner'))).toContain('chủ');
  });
});

describe('settings: nickname and password', () => {
  const sessions = [{ id: 's1', deviceLabel: 'Chrome on Android', createdAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-02T09:00:00Z', current: true }];
  const api = (extra = {}) => fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok(sessions)), ...extra });

  it('ACC-4: shows the nickname, saves a new one and says so', async () => {
    const a = api({ setNickname: vi.fn(async (name: string) => ok({ ...me, displayName: name })) });
    mountSettings(root, a, vi.fn());
    await flush();
    expect(root.querySelector<HTMLInputElement>('input[name="displayName"]')!.value).toBe('Mẹ');

    fill(root, 'input[name="displayName"]', 'Chị Hai');
    root.querySelector<HTMLFormElement>('form[data-nickname]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(a.setNickname).toHaveBeenCalledWith('Chị Hai');
    expect(text(root.querySelector('[data-nickname-status]')!)).toContain('Đã lưu');
    expect(text(root)).toContain('Chị Hai');
  });

  it('UX-13: shows a refused nickname in words and keeps what was typed', async () => {
    const a = api({ setNickname: vi.fn(async () => fail('invalid_display_name')) });
    mountSettings(root, a, vi.fn());
    await flush();
    fill(root, 'input[name="displayName"]', 'x');
    root.querySelector<HTMLFormElement>('form[data-nickname]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('Tên hiển thị');
    expect(root.querySelector<HTMLInputElement>('input[name="displayName"]')!.value).toBe('x');
  });

  it('ACC-21: changes the password, clears the fields, and reloads the device list', async () => {
    const a = api();
    mountSettings(root, a, vi.fn());
    await flush();
    fill(root, 'input[name="current"]', 'old password!');
    fill(root, 'input[name="password"]', 'brand new password');
    root.querySelector<HTMLFormElement>('form[data-password]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(a.changePassword).toHaveBeenCalledWith('old password!', 'brand new password');
    expect(text(root.querySelector('[data-password-status]')!)).toContain('Đã đổi mật khẩu');
    expect(root.querySelector<HTMLInputElement>('input[name="current"]')!.value).toBe('');
    expect(root.querySelector<HTMLInputElement>('input[name="password"]')!.value).toBe('');
    expect(a.sessions).toHaveBeenCalledTimes(2);
  });

  it('ACC-21: says the current password is wrong, and does not reload devices', async () => {
    const a = api({ changePassword: vi.fn(async () => fail('wrong_password')) });
    mountSettings(root, a, vi.fn());
    await flush();
    fill(root, 'input[name="current"]', 'nope nope nope');
    fill(root, 'input[name="password"]', 'brand new password');
    root.querySelector<HTMLFormElement>('form[data-password]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('Mật khẩu hiện tại không đúng');
    expect(a.sessions).toHaveBeenCalledTimes(1);
  });

  it('ACC-22: gives the password manager a username and the right autocomplete hints', async () => {
    mountSettings(root, api(), vi.fn());
    await flush();
    const form = root.querySelector('form[data-password]')!;
    expect(form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!.value).toBe('mom');
    expect(form.querySelector('input[name="current"]')!.getAttribute('autocomplete')).toBe('current-password');
    expect(form.querySelector('input[name="password"]')!.getAttribute('autocomplete')).toBe('new-password');
    const ids = [...form.querySelectorAll('input[id]')].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const input of form.querySelectorAll<HTMLInputElement>('input[id]')) {
      expect(form.querySelector(`label[for="${input.id}"]`), `label for #${input.id}`).not.toBeNull();
    }
  });
});

describe('owner: switching members off and on', () => {
  const owner = { gomId: 'boss', displayName: 'Boss', isOwner: true };
  const members = [
    { gomId: 'boss', displayName: 'Boss', isOwner: true, disabled: false, createdAt: '2026-11-01T00:00:00Z' },
    { gomId: 'minh', displayName: 'Minh', isOwner: false, disabled: false, createdAt: '2026-11-25T00:00:00Z' },
    { gomId: 'lan', displayName: 'Lan', isOwner: false, disabled: true, createdAt: '2026-11-26T00:00:00Z' },
  ];
  const api = (extra = {}) => fakeApi({
    me: vi.fn(async () => ok(owner)), invites: vi.fn(async () => ok([])), members: vi.fn(async () => ok(members)), ...extra,
  });

  /** Opens a member's "⋯" menu and gives back its actions (`[data-row-actions]`, outside the row, as in the chat list). */
  const menuOf = async (gomId: string) => {
    root.querySelector<HTMLButtonElement>(`[data-member="${gomId}"] button[data-row-more]`)!.click();
    await flush();
    return root.querySelector<HTMLElement>('[data-row-actions]')!;
  };

  it('ACC-12, OWN-6: offers to lock an active member, to unlock a locked one, and nothing for the owner', async () => {
    mountOwner(root, api(), vi.fn(), 'https://gom.test', 'members');
    await flush();
    expect(root.querySelector('[data-member="boss"] button')).toBeNull();
    let menu = await menuOf('minh');
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((b) => text(b))).toEqual(['Tạo liên kết đặt lại mật khẩu', 'Khóa tài khoản']);
    menu.querySelector<HTMLButtonElement>('[data-close-menu]')!.click();
    await flush();
    menu = await menuOf('lan');
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((b) => text(b))).toEqual(['Mở khóa']);
    expect(text(root.querySelector('[data-member="lan"]')!)).toContain('Đã khóa');
  });

  it('OWN-1: opens the actions in a menu like the chat list\'s, named for the member, that closes once one is chosen', async () => {
    mountOwner(root, api(), vi.fn(), 'https://gom.test', 'members');
    await flush();
    const more = root.querySelector<HTMLButtonElement>('[data-member="minh"] button[data-row-more]')!;
    expect(more.getAttribute('aria-label')).toBe('Tùy chọn cho Minh');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[data-row-actions]')).toBeNull();
    const menu = await menuOf('minh');
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.getAttribute('aria-label')).toBe('Tùy chọn cho Minh');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(menu.querySelector('[role="menuitem"]'));
    menu.querySelector<HTMLButtonElement>('button[data-disable]')!.click();
    await flush();
    expect(root.querySelector('[data-row-actions]')).toBeNull();
  });

  it.each([
    ['Escape', (m: HTMLElement) => m.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['a tap outside', () => root.querySelector<HTMLElement>('[data-scrim]')!.click()],
    ['"Đóng"', (m: HTMLElement) => m.querySelector<HTMLElement>('[data-close-menu]')!.click()],
  ] as const)('UX-15: closes the menu on %s, back to its "⋯", doing nothing', async (_how, close) => {
    const a = api();
    mountOwner(root, a, vi.fn(), 'https://gom.test', 'members');
    await flush();
    close(await menuOf('minh'));
    await flush();
    expect(root.querySelector('[data-row-actions]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[data-member="minh"] button[data-row-more]'));
    expect(a.disableMember).not.toHaveBeenCalled();
  });

  it('ACC-12: disables a member and reloads the list', async () => {
    const a = api();
    mountOwner(root, a, vi.fn(), 'https://gom.test', 'members');
    await flush();
    (await menuOf('minh')).querySelector<HTMLButtonElement>('button[data-disable]')!.click();
    await flush();
    expect(a.disableMember).not.toHaveBeenCalled();   // asked first
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    await flush();
    expect(a.disableMember).toHaveBeenCalledWith('minh');
    expect(a.members).toHaveBeenCalledTimes(2);
  });

  it('UX-10: asks before locking an account in one shape: what it is, who, what happens, a button named for the act, the way out', async () => {
    const a = api();
    mountOwner(root, a, vi.fn(), 'https://gom.test', 'members');
    await flush();
    (await menuOf('minh')).querySelector<HTMLButtonElement>('button[data-disable]')!.click();
    await flush();
    const q = root.querySelector<HTMLElement>('[data-question]')!;
    expect(text(q.querySelector('h2')!)).toBe('Khóa tài khoản này?');
    expect(text(q.querySelector('[data-question-thing]')!)).toContain('Minh');
    expect(text(q.querySelector('[data-question-thing]')!)).toContain('@minh');
    expect(text(q.querySelector('.hint')!)).toContain('đăng xuất khỏi mọi thiết bị');
    expect(text(q.querySelector('[data-question-yes]')!)).toBe('Khóa tài khoản');
    expect(text(q.querySelector('[data-question-no]')!)).toBe('Không');
    q.querySelector<HTMLButtonElement>('[data-question-no]')!.click();
    await flush();
    expect(root.querySelector('[data-question]')).toBeNull();
    expect(a.disableMember).not.toHaveBeenCalled();
  });

  it('UX-15: leaves the account alone when the question is closed with Escape', async () => {
    const a = api();
    mountOwner(root, a, vi.fn(), 'https://gom.test', 'members');
    await flush();
    (await menuOf('minh')).querySelector<HTMLButtonElement>('button[data-disable]')!.click();
    await flush();
    root.querySelector('[data-question]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(root.querySelector('[data-question]')).toBeNull();
    expect(a.disableMember).not.toHaveBeenCalled();
  });

  it('ACC-12: enables a member and reloads the list', async () => {
    const a = api();
    mountOwner(root, a, vi.fn(), 'https://gom.test', 'members');
    await flush();
    (await menuOf('lan')).querySelector<HTMLButtonElement>('button[data-enable]')!.click();
    await flush();
    expect(a.enableMember).toHaveBeenCalledWith('lan');
    expect(a.members).toHaveBeenCalledTimes(2);
  });

  it('UX-4: shows a failure in words', async () => {
    const a = api({ disableMember: vi.fn(async () => fail('cannot_disable_owner')) });
    mountOwner(root, a, vi.fn(), 'https://gom.test', 'members');
    await flush();
    (await menuOf('minh')).querySelector<HTMLButtonElement>('button[data-disable]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    await flush();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('settings: profile and appearance', () => {
  const api = () => fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])) });
  const meta = () => document.querySelector('meta[name="color-scheme"]')!.getAttribute('content');
  const radio = (value: string) => root.querySelector<HTMLInputElement>(`input[name="scheme"][value="${value}"]`)!;
  beforeEach(() => { document.head.innerHTML = '<meta name="color-scheme" content="light dark">'; localStorage.clear(); });

  it('SET-13: shows who you are in a profile card, with an avatar of your initials', async () => {
    mountSettings(root, api(), vi.fn());
    await flush();
    const card = root.querySelector('[data-profile]')!;
    expect(text(card)).toContain('Mẹ');
    expect(text(card)).toContain('@mom');
    expect(card.querySelector('.av')!.textContent).toBe('M');
  });

  it('SET-5: offers system, light and dark, with the one in use chosen', async () => {
    mountSettings(root, api(), vi.fn());
    await flush();
    expect(['system', 'light', 'dark'].map((v) => radio(v).checked)).toEqual([true, false, false]);
    expect(root.querySelector('[data-scheme] .seg')).not.toBeNull();   // the three in one sliding-free choice, not a list of rows
    expect([...root.querySelectorAll('[data-scheme] .seg-opt')].map((l) => text(l))).toEqual(['Hệ thống', 'Sáng', 'Tối']);
  });

  it('SET-5: applies and remembers a choice at once, and going back to the system forgets it', async () => {
    mountSettings(root, api(), vi.fn());
    await flush();
    radio('dark').checked = true; radio('dark').dispatchEvent(new Event('change', { bubbles: true })); await flush();
    expect(meta()).toBe('dark');
    expect(localStorage.getItem('color-scheme')).toBe('dark');
    expect(radio('dark').checked).toBe(true);
    radio('light').checked = true; radio('light').dispatchEvent(new Event('change', { bubbles: true })); await flush();
    expect(meta()).toBe('light');
    radio('system').checked = true; radio('system').dispatchEvent(new Event('change', { bubbles: true })); await flush();
    expect(meta()).toBe('light dark');
    expect(localStorage.getItem('color-scheme')).toBeNull();
  });

  it('SET-5: opens with the stored choice selected', async () => {
    localStorage.setItem('color-scheme', 'dark');
    mountSettings(root, api(), vi.fn());
    await flush();
    expect(radio('dark').checked).toBe(true);
    expect(radio('system').checked).toBe(false);
  });
});

describe('settings: the profile picture', () => {
  const withPicture = (avatar: string | null, extra: Record<string, unknown> = {}) =>
    fakeApi({ me: vi.fn(async () => ok({ ...me, avatar })), sessions: vi.fn(async () => ok([])), ...extra });
  const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], 'me.jpg', { type: 'image/jpeg' });
  const choose = async () => {
    const input = root.querySelector<HTMLInputElement>('[data-avatar-file]')!;
    Object.defineProperty(input, 'files', { value: [photo()], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 50 && document.querySelector('[data-crop-image]') === null; i++) await new Promise((r) => setTimeout(r, 5));
  };

  it('MED-13: shows the still picture in Hồ sơ when the device asks for less motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-motion'), addEventListener: () => {}, removeEventListener: () => {} }));
    mountSettings(root, withPicture('a1'), vi.fn());
    await flush();
    expect(root.querySelector('[data-avatar] .me-pic img')!.getAttribute('src')).toBe('/api/avatars/a1');
    vi.unstubAllGlobals();
  });

  it('MED-52: a picture past the limit is said beside it, with the picture limit, and is neither cut nor sent', async () => {
    const setAvatar = vi.fn(async () => ok({ avatar: 'a2' }));
    mountSettings(root, withPicture(null, { setAvatar }), vi.fn());
    await flush();
    const input = root.querySelector<HTMLInputElement>('[data-avatar-file]')!;
    const big = photo();
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    Object.defineProperty(input, 'files', { value: [big], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(text(root.querySelector('[data-avatar] [role="alert"]')!)).toBe('Ảnh quá lớn (tối đa 10 MB).');
    expect(document.querySelector('[data-crop-image]')).toBeNull();
    expect(setAvatar).not.toHaveBeenCalled();
  });

  it('SET-13: shows your picture in the profile card instead of the initials', async () => {
    mountSettings(root, withPicture('a1'), vi.fn());
    await flush();
    expect(root.querySelector('[data-profile] .av img')!.getAttribute('src')).toBe('/api/avatars/a1?moving=1');
  });

  it('MED-13: shows a chosen photo in the crop dialog, and saves it only when asked', async () => {
    const setAvatar = vi.fn(async () => ok({ avatar: 'a2' }));
    mountSettings(root, withPicture(null, { setAvatar }), vi.fn());
    await flush();
    await choose();
    expect(document.querySelector('[data-crop-image]')!.getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
    expect(setAvatar).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('[data-crop-save]')!.click();
    await flush();
    expect(setAvatar).toHaveBeenCalledWith(expect.objectContaining({ name: 'me.jpg' }), undefined);
    expect(root.querySelector('[data-avatar] .me-pic img')!.getAttribute('src')).toBe('/api/avatars/a2/large');
    expect(root.querySelector('[data-profile] .av img')!.getAttribute('src')).toBe('/api/avatars/a2?moving=1');
    expect(document.querySelector('[data-crop]')).toBeNull();
    expect(text(root.querySelector('[data-avatar-status]')!)).toBe('Đã lưu ảnh.');
  });

  it('MED-13: forgets a chosen photo on "Hủy"', async () => {
    const setAvatar = vi.fn(async () => ok({ avatar: 'a2' }));
    mountSettings(root, withPicture(null, { setAvatar }), vi.fn());
    await flush();
    await choose();
    document.querySelector<HTMLButtonElement>('[data-crop-cancel]')!.click();
    await flush();
    expect(document.querySelector('[data-crop]')).toBeNull();
    expect(setAvatar).not.toHaveBeenCalled();
  });

  it('UX-4: says why a photo was refused', async () => {
    mountSettings(root, withPicture(null, { setAvatar: vi.fn(async () => fail('invalid_image', 422)) }), vi.fn());
    await flush();
    await choose();
    document.querySelector<HTMLButtonElement>('[data-crop-save]')!.click();
    await flush();
    expect(text(root.querySelector('[data-avatar] [role="alert"]')!)).toBe(errorText(fail('invalid_image', 422)));
  });

  it('SET-13: goes back to the initials', async () => {
    const a = withPicture('a1');
    mountSettings(root, a, vi.fn());
    await flush();
    root.querySelector<HTMLButtonElement>('[data-avatar-pick]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-avatar-remove]')!.click();
    await flush();
    expect(a.removeAvatar).toHaveBeenCalled();
    expect(root.querySelector('[data-profile] .av img')).toBeNull();
    expect(root.querySelector('[data-profile] .av')!.textContent).toBe('M');
    expect(root.querySelector('[data-avatar-remove]')).toBeNull();
  });

  it('SET-13: keeps the picture when the name is changed', async () => {
    mountSettings(root, withPicture('a1', { setNickname: vi.fn(async () => ok({ ...me, displayName: 'Chị Hai' })) }), vi.fn());
    await flush();
    fill(root, '#display-name', 'Chị Hai');
    root.querySelector('form[data-nickname]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(root.querySelector('[data-profile] .av img')!.getAttribute('src')).toBe('/api/avatars/a1?moving=1');
  });
});

describe('settings: with no connection', () => {
  afterEach(() => { noConnection$.value = null; });

  it('UX-39: Settings and Contacts show the bar the chats show', async () => {
    noConnection$.value = () => {};
    mountSettings(root, fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])) }), vi.fn());
    await flush();
    expect(root.querySelector('.settings > .warn')).not.toBeNull();
    const contacts = document.createElement('div');
    document.body.append(contacts);
    mountFriends(contacts, fakeApi({ me: vi.fn(async () => ok(me)) }), vi.fn(), 'https://gom.example');
    await flush();
    expect(contacts.querySelector('.settings > .warn')).not.toBeNull();
  });
});

describe('api: the profile picture', () => {
  // no requirement: the shape of the request the page sends
  it('sends the photo itself with PUT /api/me/avatar, and removes it with DELETE', async () => {
    const fetchFn = vi.fn(async (_u: string, init?: RequestInit) => init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ avatar: 'a9' }));
    const api = createApi(fetchFn as unknown as typeof fetch);
    const picture = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    expect(await api.setAvatar(picture)).toEqual({ ok: true, data: { avatar: 'a9' } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method, init.body]).toEqual(['/api/me/avatar', 'PUT', picture]);
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/octet-stream');
    expect(await api.removeAvatar()).toEqual({ ok: true, data: undefined });
    expect((fetchFn.mock.calls[1] as unknown as [string, RequestInit])[1].method).toBe('DELETE');
    await api.setAvatar(picture, { x: 0.25, y: 0, size: 1 });
    expect((fetchFn.mock.calls[2] as unknown as [string])[0]).toBe('/api/me/avatar?x=0.25&y=0&size=1');
  });
});

describe('settings: the cover and "Giới thiệu"', () => {
  const who = (extra: Record<string, unknown> = {}, calls: Record<string, unknown> = {}) =>
    fakeApi({ me: vi.fn(async () => ok({ ...me, avatar: null, cover: null, about: null, ...extra })), sessions: vi.fn(async () => ok([])), ...calls });
  const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], 'bia.jpg', { type: 'image/jpeg' });
  const choose = async () => {
    const input = root.querySelector<HTMLInputElement>('[data-cover-file]')!;
    Object.defineProperty(input, 'files', { value: [photo()], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 50 && document.querySelector('[data-crop-image]') === null; i++) await new Promise((r) => setTimeout(r, 5));
  };
  const mounted = async (a: ReturnType<typeof who>) => { mountSettings(root, a, vi.fn()); await flush(); };
  const row = () => root.querySelector<HTMLElement>('[data-about-row]')!;
  const save = () => root.querySelector<HTMLFormElement>('form[data-about]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  it('SET-13: shows a plain band and offers to add a cover when there is none', async () => {
    await mounted(who());
    expect(root.querySelector('[data-avatar] img.pf-cover')).toBeNull();
    expect(root.querySelector('[data-avatar] svg.pf-cover')!.getAttribute('viewBox')).toBe('0 0 1600 600');
    expect(root.querySelector('[data-cover-pick]')!.getAttribute('aria-label')).toBe('Thêm ảnh bìa');
    expect(root.querySelector('[data-cover-remove]')).toBeNull();
    expect(root.querySelector('[data-cover-file]')!.getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');
  });

  it('SET-13: shows the cover, and saves a new one with the strip chosen', async () => {
    const setCover = vi.fn(async () => ok({ cover: 'c2' }));
    await mounted(who({ cover: 'c1' }, { setCover }));
    expect(root.querySelector('[data-avatar] img.pf-cover')!.getAttribute('src')).toBe('/api/covers/c1');
    expect(root.querySelector('[data-cover-pick]')!.getAttribute('aria-label')).toBe('Đổi ảnh bìa');
    await choose();
    document.querySelector<HTMLButtonElement>('[data-crop-save]')!.click();
    await flush();
    expect(setCover).toHaveBeenCalledWith(expect.any(File), undefined);
    expect(root.querySelector('[data-avatar] img.pf-cover')!.getAttribute('src')).toBe('/api/covers/c2');
  });

  it('UX-42: the pencil on a picture offers to choose, view and remove it, and nothing to remove is loose on the page', async () => {
    await mounted(who({ avatar: 'a1', cover: 'c1' }));
    expect(root.querySelector('[data-avatar-remove], [data-cover-remove]')).toBeNull();
    for (const [kind, src] of [['avatar', '/api/avatars/a1/large'], ['cover', '/api/covers/c1']] as const) {
      const chooser = vi.spyOn(root.querySelector<HTMLInputElement>(`[data-${kind}-file]`)!, 'click');
      const open = async () => { root.querySelector<HTMLButtonElement>(`[data-${kind}-pick]`)!.click(); await flush(); };
      await open();
      expect(root.querySelector(`[data-${kind}-remove]`)).not.toBeNull();
      root.querySelector<HTMLButtonElement>(`[data-${kind}-choose]`)!.click();
      expect(chooser).toHaveBeenCalledOnce();
      await flush();
      await open();
      root.querySelector<HTMLButtonElement>(`[data-${kind}-view]`)!.click();
      expect(document.querySelector('[data-picture-viewer] img')!.getAttribute('src')).toBe(src);
      document.querySelector<HTMLButtonElement>('[data-picture-viewer] [data-viewer-close]')!.click();
      await flush();
    }
  });

  it('UX-42: with no picture yet, the pencil opens the chooser at once', async () => {
    await mounted(who());
    const chooser = vi.spyOn(root.querySelector<HTMLInputElement>('[data-cover-file]')!, 'click');
    root.querySelector<HTMLButtonElement>('[data-cover-pick]')!.click();
    await flush();
    expect(chooser).toHaveBeenCalledOnce();
    expect(root.querySelector('[role="menu"]')).toBeNull();
  });

  it('SET-13: removes the cover', async () => {
    const removeCover = vi.fn(async () => ok(undefined));
    await mounted(who({ cover: 'c1' }, { removeCover }));
    root.querySelector<HTMLButtonElement>('[data-cover-pick]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-cover-remove]')!.click();
    await flush();
    expect(removeCover).toHaveBeenCalled();
    expect(root.querySelector('[data-avatar] img.pf-cover')).toBeNull();
  });

  it('MED-19: opens your picture or cover large when it is pressed', async () => {
    await mounted(who({ avatar: 'a1', cover: 'c1' }));
    for (const [press, src] of [['[data-view-picture]', '/api/avatars/a1/large'], ['[data-view-cover]', '/api/covers/c1']] as const) {
      root.querySelector<HTMLButtonElement>(press)!.click();
      expect(document.querySelector('[data-picture-viewer] img')!.getAttribute('src')).toBe(src);
      document.querySelector<HTMLButtonElement>('[data-picture-viewer] [data-viewer-close]')!.click();
    }
  });

  it('ACC-19: shows "Chưa có" until something is said, then saves it', async () => {
    const setAbout = vi.fn(async (about: string) => ok({ about: about.trim() }));
    await mounted(who({}, { setAbout }));
    expect(text(row())).toContain('Chưa có');
    const area = row().querySelector('textarea')!;
    expect(area.getAttribute('maxlength')).toBe('200');
    fill(root, '#about', ' Ở Đà Lạt ');
    save();
    await flush();
    expect(setAbout).toHaveBeenCalledWith(' Ở Đà Lạt ');
    expect(text(row().querySelector('summary')!)).toContain('Ở Đà Lạt');
    expect(root.querySelector<HTMLTextAreaElement>('#about')!.value).toBe('Ở Đà Lạt');
  });

  it('UX-13: says why it was refused and keeps what was typed', async () => {
    await mounted(who({ about: 'cũ' }, { setAbout: vi.fn(async () => fail('invalid_about')) }));
    fill(root, '#about', '1\n2\n3\n4\n5\n6');
    save();
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('200 ký tự');
    expect(root.querySelector<HTMLTextAreaElement>('#about')!.value).toBe('1\n2\n3\n4\n5\n6');
  });
});

describe('api: the cover and "Giới thiệu"', () => {
  // no requirement: the shape of the request the page sends
  it('sends the photo with the strip chosen, removes it, and saves the words', async () => {
    const fetchFn = vi.fn(async (_u: string, init?: RequestInit) => init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ cover: 'c9', about: 'a' }));
    const api = createApi(fetchFn as unknown as typeof fetch);
    const picture = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    await api.setCover(picture, { x: 0, y: 0.5, size: 1 });
    await api.removeCover();
    await api.setAbout('a');
    const calls = fetchFn.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url, init]) => [url, init.method])).toEqual([['/api/me/cover?x=0&y=0.5&size=1', 'PUT'], ['/api/me/cover', 'DELETE'], ['/api/me/about', 'PUT']]);
    expect(JSON.parse(calls[2]![1].body as string)).toEqual({ about: 'a' });
  });

  it('MED-13: says in words that a moving picture is not a cover', () => {
    expect(errorText(fail('animated_cover'))).toContain('ảnh động');
  });
});

describe('settings: deleting the account', () => {
  const api = (extra = {}, who = me) => fakeApi({ me: vi.fn(async () => ok(who)), sessions: vi.fn(async () => ok([])), ...extra });
  const button = () => root.querySelector<HTMLButtonElement>('[data-delete-button]')!;

  it('ACC-13: sends DELETE /api/me with what was typed and the password', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    await createApi(fetchFn).deleteAccount('mom', 'secret one');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method, JSON.parse(init.body as string)]).toEqual(['/api/me', 'DELETE', { gomId: 'mom', password: 'secret one' }]);
  });

  it('ACC-13: is not offered to the owner', async () => {
    mountSettings(root, api({}, { ...me, isOwner: true }), vi.fn());
    await flush();
    expect(root.querySelector('[data-delete-account]')).toBeNull();
  });

  it('ACC-13: says what it does, and can be pressed only once the Gom ID (an @ and capitals do not matter) and the password are typed', async () => {
    mountSettings(root, api(), vi.fn());
    await flush();
    const card = root.querySelector('[data-delete-account]')!;
    expect(text(card)).toContain('Không thể hoàn tác');
    expect(text(card)).toContain('Tài khoản đã xóa');
    expect(button().disabled).toBe(true);
    fill(root, '#delete-confirm', 'mo');
    await flush();
    expect(button().disabled).toBe(true);
    fill(root, '#delete-confirm', ' @MOM ');
    await flush();
    expect(button().disabled).toBe(true);
    fill(root, 'input[name="delete-password"]', 'secret one');
    await flush();
    expect(button().disabled).toBe(false);
  });

  it('ACC-13: deletes and goes to sign-in; a refusal is shown and nothing moves', async () => {
    const go = vi.fn();
    const deleteAccount = vi.fn(async () => ok(undefined));
    mountSettings(root, api({ deleteAccount }), go);
    await flush();
    fill(root, '#delete-confirm', 'mom');
    fill(root, 'input[name="delete-password"]', 'secret one');
    await flush();
    root.querySelector('[data-delete-account]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(deleteAccount).toHaveBeenCalledWith('mom', 'secret one');
    expect(go).toHaveBeenCalledWith('/sign-in');

    const go2 = vi.fn();
    mountSettings(root, api({ deleteAccount: vi.fn(async () => fail('confirm_mismatch', 400)) }), go2);
    await flush();
    fill(root, '#delete-confirm', 'mom');
    fill(root, 'input[name="delete-password"]', 'secret one');
    await flush();
    root.querySelector('[data-delete-account]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(go2).not.toHaveBeenCalled();
    expect(text(root)).toContain(errorText(fail('confirm_mismatch', 400)));
  });

  it('ACC-13: shows a deleted member to the owner as such, with nothing to press', async () => {
    const owner = { gomId: 'boss', displayName: 'Boss', isOwner: true };
    mountOwner(root, fakeApi({ me: vi.fn(async () => ok(owner)), invites: vi.fn(async () => ok([])),
      members: vi.fn(async () => ok([{ gomId: 'lan', displayName: 'Tài khoản đã xóa', isOwner: false, disabled: true, deleted: true, createdAt: '2026-11-01T00:00:00Z' }])) }), vi.fn(), 'https://gom.test', 'members');
    await flush();
    const row = [...root.querySelectorAll('li')].find((li) => text(li).includes('@lan'))!;
    expect(text(row)).toContain('Đã xóa');
    expect(text(row)).not.toContain('Đã khóa');
    expect(row.querySelector('button')).toBeNull();
  });
});
