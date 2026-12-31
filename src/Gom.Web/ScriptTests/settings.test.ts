import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSettings, sectionOf, type SettingsNav } from '../Scripts/pages/settings.js';
import { fail, fakeApi, fill, flush, ok, text } from './helpers.js';
import { chosenTakeCalls } from '../Scripts/calls/here.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };
const sessions = [
  { id: 's1', deviceLabel: 'Chrome on Android', current: true, createdAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z' },
  { id: 's2', deviceLabel: 'Firefox on Linux', current: false, createdAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-25T08:00:00Z' },
];
const api = (over: Parameters<typeof fakeApi>[0] = {}) => fakeApi({
  me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok(sessions)), blocks: vi.fn(async () => ok([])),
  pushState: vi.fn(async () => fail('unknown', 404)), ...over,
});

/** The address bar, by hand: where it is, what was pushed, and a way to press Back. */
function fakeNav(start: string): SettingsNav & { at: string; pushed: string[]; replaced: string[]; back(to: string): void } {
  let pop: () => void = () => undefined;
  const nav = {
    at: start, pushed: [] as string[], replaced: [] as string[],
    path: () => nav.at,
    push: (p: string) => { nav.at = p; nav.pushed.push(p); },
    replace: (p: string) => { nav.at = p; nav.replaced.push(p); },
    onPop: (callback: () => void) => { pop = callback; },
    back: (to: string) => { nav.at = to; pop(); },
  };
  return nav;
}

const open = () => root.querySelector<HTMLElement>('.settings')!.dataset['open'];
const visible = () => [...root.querySelectorAll<HTMLElement>('.part')].filter((p) => !p.hidden).map((p) => p.dataset['part']);
const click = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));

describe('settings: loading', () => {
  // no requirement: speed, the lists are not held back by another answer
  it('lists the signed-in devices while the notification state is still on its way', async () => {
    mountSettings(root, api({ pushState: vi.fn(() => new Promise<never>(() => undefined)) }), vi.fn(), undefined, undefined, fakeNav('/settings/devices'));
    await flush();
    expect(text(root)).toContain('Firefox on Linux');
  });
});

describe('settings: where a refusal is said', () => {
  const submit = (form: string) => root.querySelector<HTMLFormElement>(form)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const refuse = async (at: string) => {
    mountSettings(root, api({ setAbout: vi.fn(async () => fail('invalid_about')) }), vi.fn(), undefined, undefined, fakeNav(at));
    await flush();
    submit('form[data-about]');
    await flush();
  };

  it('SET-1: is the open part, not the menu a phone has put away, and is brought into view', async () => {
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    await refuse('/settings/profile');
    expect(text(root.querySelector('.settings-pane [role="alert"]')!)).toContain('200 ký tự');
    expect(root.querySelector('.settings-menu [role="alert"]')).toBeNull();
    expect(into).toHaveBeenCalledTimes(1);
    expect(into.mock.contexts[0]).toBe(root.querySelector('.settings-pane [role="alert"]'));
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('SET-1: is the menu while no part is open (a wide screen shows both)', async () => {
    await refuse('/settings');
    expect(text(root.querySelector('.settings-menu [role="alert"]')!)).toContain('200 ký tự');
    expect(root.querySelector('.settings-pane > .page > [role="alert"]')).toBeNull();
  });
});

describe('settings: the parts and their addresses', () => {
  it('CON-8: has the three places at the foot of the menu with Settings lit', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'));
    await flush();
    expect(root.querySelector('.settings-menu .tabbar [aria-current="page"]')!.getAttribute('href')).toBe('/settings');
    expect(root.querySelector('.settings-menu header.bar a[href="/"]')).toBeNull();
  });

  it('SET-1: knows a part by its address, and takes anything else for the menu', () => {
    expect(sectionOf('/settings')).toBeNull();
    expect(sectionOf('/settings/appearance')).toBe('appearance');
    expect(sectionOf('/settings/account/')).toBe('account');
    expect(sectionOf('/settings/nope')).toBeNull();
    expect(sectionOf('/settings/account/more')).toBeNull();
  });

  it('SET-1: lists each part with what it is set to now', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'));
    await flush();
    const row = (s: string) => text(root.querySelector(`[data-section-link="${s}"]`)!);
    expect(row('appearance')).toContain('Giao diện và ngôn ngữ');
    expect(row('appearance')).toContain('Ngọc');
    expect(row('privacy')).toContain('Báo đã xem: bật');
    expect(row('account')).toContain('Mật khẩu · 2 thiết bị đang đăng nhập');
    expect(row('notifications')).toContain('Không có trên thiết bị này');
    expect(root.querySelector('[data-section-link="invites"]')).toBeNull();
    expect(open()).toBe('');
  });

  it('SET-13: heads the profile card with your cover, or the plain tint when you have none, with your picture and name under it', async () => {
    mountSettings(root, api(), vi.fn());
    await flush();
    expect(root.querySelector('[data-profile] [data-profile-cover] svg.pf-cover')).not.toBeNull();
    expect(root.querySelector('[data-profile] [data-profile-cover] img')).toBeNull();
    expect(text(root.querySelector('[data-profile] .t')!)).toContain('Mẹ');
    const other = document.createElement('div');
    document.body.append(other);
    mountSettings(other, api({ me: vi.fn(async () => ok({ ...me, cover: 'cv7' })) }), vi.fn());
    await flush();
    expect(other.querySelector('[data-profile] [data-profile-cover] img')!.getAttribute('src')).toBe('/api/covers/cv7');
  });

  it('SET-1: the bar\'s back arrow goes one step back like the phone\'s back button, with no page load (a part opened from the menu)', async () => {
    const nav = fakeNav('/settings');
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav);
    await flush();
    click(root.querySelector('[data-section-link="appearance"]')!);
    await flush();
    const back = vi.spyOn(history, 'back').mockImplementation(() => nav.back('/settings'));
    const arrow = root.querySelector<HTMLAnchorElement>('.settings-pane .bar a.ib')!;
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    arrow.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);   // the link is not followed (that loaded the page again)
    expect(back).toHaveBeenCalledTimes(1);
    expect(open()).toBe('');
    back.mockRestore();
  });

  it('SET-1: the back arrow of a part opened by its address leads to the menu in place', async () => {
    const nav = fakeNav('/settings/privacy');
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav);
    await flush();
    const back = vi.spyOn(history, 'back').mockImplementation(() => undefined);
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    root.querySelector('.settings-pane .bar a.ib')!.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(back).not.toHaveBeenCalled();
    expect(nav.replaced).toEqual(['/settings']);
    expect(open()).toBe('');
    back.mockRestore();
  });

  it('SET-1, PLT-3: opens a part in place with its own address, and Back returns to the menu', async () => {
    const nav = fakeNav('/settings');
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav);
    await flush();
    expect(visible()).toEqual(['profile']);   // beside the menu on a wide screen; a phone shows only the menu
    click(root.querySelector('[data-section-link="appearance"]')!);
    await flush();
    expect(nav.pushed).toEqual(['/settings/appearance']);
    expect(open()).toBe('appearance');
    expect(visible()).toEqual(['appearance']);
    expect(text(root.querySelector('.settings-pane h1')!)).toBe('Giao diện và ngôn ngữ');
    expect(root.querySelector('[data-section-link="appearance"]')!.getAttribute('aria-current')).toBe('page');
    nav.back('/settings');
    await flush();
    expect(open()).toBe('');
  });

  it('SET-5: has a slider for how dark the dark is: drawn at once, kept for the device, and off while pure black is on', async () => {
    localStorage.clear();
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings/appearance'));
    await flush();
    const slider = root.querySelector<HTMLInputElement>('#lift')!;
    expect(slider.value).toBe('72');
    slider.value = '50'; slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--lift')).toBe('50%');
    expect(localStorage.getItem('gom-dark-lift')).toBe('50');
    const black = root.querySelector<HTMLInputElement>('[data-black-switch]')!;
    black.checked = true; black.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(root.querySelector<HTMLInputElement>('#lift')!.disabled).toBe(true);
    black.checked = false; black.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  });

  // no requirement: layout and look, from design/design-notes.md
  it('keeps the open part while the view fades out to another tab (the address no longer Settings)', async () => {
    const nav = fakeNav('/settings/appearance');
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav);
    await flush();
    expect(visible()).toEqual(['appearance']);
    nav.back('/');   // the tab to Chats: the address moves on, this view is still on screen a moment
    await flush();
    expect(visible()).toEqual(['appearance']);
    expect(open()).toBe('appearance');
  });

  it('PLT-3: leaves a click with a modifier key to the browser (a new tab)', async () => {
    const nav = fakeNav('/settings');
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav);
    await flush();
    const link = root.querySelector('[data-section-link="privacy"]')!;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(nav.pushed).toEqual([]);
  });

  it('SET-1: starts at the part its address names', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(open()).toBe('account');
    expect(visible()).toEqual(['account']);
    expect(root.querySelector('[data-part="account"] form[data-password]')).not.toBeNull();
  });

  it('SET-3: sends a member who reaches an owner part to the menu, and the owner sees every owner part', async () => {
    const nav = fakeNav('/settings/storage');
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav);
    await flush();
    expect(nav.replaced).toEqual(['/settings']);
    expect(open()).toBe('');
    expect(root.querySelector('[data-part="storage"]')).toBeNull();

    const ownerRoot = document.createElement('div');
    document.body.append(ownerRoot);
    mountSettings(ownerRoot, api({ me: vi.fn(async () => ok({ ...me, isOwner: true, twoStep: true })) }), vi.fn(), undefined, undefined, fakeNav('/settings'));
    await flush();
    expect([...ownerRoot.querySelectorAll('[data-section-link]')].map((a) => a.getAttribute('data-section-link')).slice(-7))
      .toEqual(['invites', 'requests', 'members', 'stickers', 'contact', 'reports', 'storage']);
    expect(ownerRoot.querySelector('[data-delete-zone]')).toBeNull();   // the owner cannot delete the account
  });

  it("OWN-8: says under each owner part what is in it, and says it again after a change there", async () => {
    const requests = vi.fn(async () => ok({ open: true, requests: [{ gomId: 'bi', displayName: 'Bi', note: 'chào', requestedAt: '2026-12-01T09:00:00Z', refused: false }] }));
    const a = api({
      me: vi.fn(async () => ok({ ...me, isOwner: true, twoStep: true })),
      invites: vi.fn(async () => ok([{ id: 'i1', createdAt: '2026-12-01T09:00:00Z', expiresAt: '2026-12-08T09:00:00Z', uses: 0, maxUses: 10, status: 'active', members: [] }])),
      members: vi.fn(async () => ok([{ gomId: 'boss', displayName: 'Boss', isOwner: true, disabled: false, createdAt: '2026-11-01T00:00:00Z' }])),
      signUpRequests: requests, allStickerPacks: vi.fn(async () => ok([])), contactMessages: vi.fn(async () => ok({ messages: [] })),
    });
    mountSettings(root, a, vi.fn(), undefined, undefined, fakeNav('/settings/requests'));
    await flush(); await flush();
    const line = (s: string) => text(root.querySelector(`[data-section-link="${s}"]`)!);
    expect(line('invites')).toContain('1 liên kết đang dùng');
    expect(line('requests')).toContain('1 người chờ duyệt');
    expect(line('members')).toContain('1 thành viên');
    expect(line('stickers')).toContain('Chưa có bộ nào');
    expect(line('contact')).toContain('Chưa có thư nào');
    requests.mockImplementation(async () => ok({ open: true, requests: [] }));
    root.querySelector<HTMLButtonElement>('[data-part="requests"] [data-approve]')!.click();
    await flush(); await flush(); await flush();
    expect(line('requests')).toContain('Đang mở, không ai chờ');
  });

  // no requirement: how the page redraws
  it("does not open the group chooser of the invites by itself when something on the page changes (after a revoke, say)", async () => {
    const a = api({
      me: vi.fn(async () => ok({ ...me, isOwner: true, twoStep: true })),
      invites: vi.fn(async () => ok([{ id: 'i1', createdAt: '2026-12-01T09:00:00Z', expiresAt: '2026-12-08T09:00:00Z', uses: 0, maxUses: 10, status: 'active', members: [] }])),
      members: vi.fn(async () => ok([{ gomId: 'boss', displayName: 'Boss', isOwner: true, disabled: false, createdAt: '2026-11-01T00:00:00Z' }])),
      conversations: vi.fn(async () => ok([{ id: 'g1', kind: 'group', title: 'Nhà', role: 'leader' }])),
      signUpRequests: vi.fn(async () => ok({ open: false, requests: [] })), allStickerPacks: vi.fn(async () => ok([])), contactMessages: vi.fn(async () => ok({ messages: [] })),
    });
    mountSettings(root, a, vi.fn(), undefined, undefined, fakeNav('/settings/invites'));
    await flush(); await flush();
    expect(root.querySelector('[data-picker="invite-group"]')).not.toBeNull();   // there is a group to choose, so the chooser is drawn (closed)
    root.querySelector<HTMLButtonElement>('[data-invite="i1"] button[data-row-more]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('button[data-revoke]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    await flush(); await flush(); await flush();
    expect(a.revokeInvite).toHaveBeenCalledWith('i1');
    expect(root.querySelector('dialog.picker[open]')).toBeNull();
  });

  it('ACC-17: sends someone signed out to sign in, and back to the same part afterwards', async () => {
    const go = vi.fn();
    mountSettings(root, api({ me: vi.fn(async () => fail('unauthorized', 401)) }), go, undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(go).toHaveBeenCalledWith('/sign-in?next=%2Fsettings%2Faccount');
  });
});

describe('settings: reloading Gom', () => {
  it('SET-11: shows the version and reloads from the menu', async () => {
    const reload = vi.fn();
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: '1.4.2', reload });
    await flush();
    const row = root.querySelector<HTMLButtonElement>('[data-reload-app]')!;
    expect(text(row)).toContain('Tải lại Gom');
    expect(text(row)).toContain('Phiên bản v1.4.2 · lấy bản mới nhất');
    row.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("SET-11: in the app, shows the app's own version beside the server's, and links to the source code", async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: '1.4.2', appVersion: () => '1.3.0', source: 'https://github.com/quaint666/gom', reload: vi.fn() });
    await flush();
    expect(text(root.querySelector('[data-versions]')!)).toBe('Phiên bản v1.4.2 · lấy bản mới nhất · ứng dụng 1.3.0');
    const link = root.querySelector<HTMLAnchorElement>('[data-source-link]')!;
    expect(link.getAttribute('href')).toBe('https://github.com/quaint666/gom');
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(text(link)).toContain('Mã nguồn và báo lỗi');
  });

  it('PLT-14: in the desktop app, tells an app older than the server\'s release where to get the new one, and says nothing otherwise', async () => {
    const releases = 'https://github.com/quaint666/gom/releases/latest';
    const mount = async (appVersion: string | null, extra: Record<string, unknown>): Promise<void> => {
      mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: '3.4.0', appVersion: () => appVersion, reload: vi.fn(), ...extra });
      await flush();
    };
    await mount('3.3.2', { releases });
    const link = root.querySelector<HTMLAnchorElement>('[data-app-update]')!;
    expect(link.getAttribute('href')).toBe(releases);
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(text(link)).toContain('Có bản ứng dụng Gom mới');
    expect(text(link)).toContain('3.4.0');
    for (const [app, extra] of [['3.4.0', { releases }], ['3.5.0', { releases }], ['3.3.2', {}], ['dev', { releases }], [null, { releases }]] as const) {
      await mount(app, extra);
      expect(root.querySelector('[data-app-update]'), `${String(app)} ${JSON.stringify(extra)}`).toBeNull();
    }
  });

  it('SET-11: has a row under the version that names the latest release and opens the page, with its own icon', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: '1.3.0', source: 'https://github.com/quaint666/gom', reload: vi.fn() });
    await flush();
    const row = root.querySelector<HTMLAnchorElement>('[data-whats-new-link]')!;
    expect(row.getAttribute('href')).toBe('/whats-new');
    expect(text(row)).toContain('Có gì mới');
    expect(text(row)).toContain('Mới nhất: v4.1.0');
    expect(row.closest('li')!.previousElementSibling!.querySelector('[data-reload-app]')).not.toBeNull();   // right under "Tải lại Gom"
    expect(row.querySelector('.lead-i')!.innerHTML).not.toBe(root.querySelector('[data-source-link] .lead-i')!.innerHTML);
  });

  it('SET-11: keeps the source-code row with the other links about Gom, after the setup guide and the policy', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: '1.3.0', source: 'https://github.com/quaint666/gom', reload: vi.fn() });
    await flush();
    const group = root.querySelector('[data-help-link]')!.closest('ul')!;
    expect([...group.querySelectorAll('li > a')].map((a) => a.hasAttribute('data-help-link') ? 'help' : a.hasAttribute('data-policy-link') ? 'policy' : a.hasAttribute('data-terms-page') ? 'terms' : a.hasAttribute('data-source-link') ? 'source' : '?'))
      .toEqual(['help', 'policy', 'terms', 'source']);
  });

  it('SET-11: has no source row when none is configured, and no app version in a browser', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: '1.4.2', source: '', reload: vi.fn() });
    await flush();
    expect(root.querySelector('[data-source-link]')).toBeNull();
    expect(text(root.querySelector('[data-versions]')!)).not.toContain('ứng dụng');
  });

  it('SET-11: says only "get the latest" without a version, and has no row when the page gives no way to reload', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings'), { version: null, reload: vi.fn() });
    await flush();
    expect(text(root.querySelector('[data-reload-app]')!)).toContain('Lấy bản mới nhất');
    const other = document.createElement('div');
    document.body.append(other);
    mountSettings(other, api(), vi.fn(), undefined, undefined, fakeNav('/settings'));
    await flush();
    expect(other.querySelector('[data-reload-app]')).toBeNull();
  });
});

describe('settings: calls in this browser', () => {
  const withApp = (appCalls: boolean) => api({ me: vi.fn(async () => ok({ ...me, appCalls })) });
  const box = () => root.querySelector<HTMLInputElement>('[data-calls-here] input');
  beforeEach(() => { localStorage.clear(); });

  it('SET-9: offers the switch only in a browser that can take calls', async () => {
    mountSettings(root, withApp(false), vi.fn(), undefined, undefined, fakeNav('/settings/notifications'));
    await flush();
    expect(box()).toBeNull();   // the app, or a browser without WebRTC
    mountSettings(root, withApp(false), vi.fn(), undefined, undefined, fakeNav('/settings/notifications'), undefined, true);
    await flush();
    expect(text(root.querySelector('[data-part="notifications"]')!)).toContain('Nhận cuộc gọi Gom trên trình duyệt này');
    expect(box()!.checked).toBe(true);   // a computer rings by default
  });

  it('SET-9: remembers that the app takes calls, and keeps the choice made for this browser', async () => {
    mountSettings(root, withApp(true), vi.fn(), undefined, undefined, fakeNav('/settings/notifications'), undefined, true);
    await flush();
    expect(localStorage.getItem('gom-app-calls')).toBe('1');
    box()!.checked = false;
    box()!.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(chosenTakeCalls()).toBe(false);
    expect(box()!.checked).toBe(false);
  });
});

describe('settings: colours', () => {
  it('SET-4: shows one row for the look, and in its sheet the five pairs, and saves the one chosen', async () => {
    const setPalette = vi.fn(async () => ok(undefined));
    mountSettings(root, api({ setPalette }), vi.fn(), undefined, undefined, fakeNav('/settings/appearance'));
    await flush();
    expect(root.querySelector('[data-look-panel]')).toBeNull();
    expect(text(root.querySelector('[data-look-open]')!)).toContain('Ngọc');
    root.querySelector<HTMLButtonElement>('[data-look-open]')!.click();
    await flush();
    const codes = (selector: string) => [...root.querySelectorAll<HTMLInputElement>(`${selector} input[name="look-palette"]`)].map((i) => i.value);
    expect(codes('[data-look-colours]')).toEqual(['ngoc', 'la', 'troi', 'man', 'nghe', 'son']);
    const man = root.querySelector<HTMLInputElement>('[data-look-colours] input[value="man"]')!;
    man.checked = true;
    man.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(setPalette).toHaveBeenCalledWith('man');
    expect(document.documentElement.dataset['palette']).toBe('man');
    expect(root.querySelector('[data-look-preview]')!.getAttribute('data-palette')).toBe('man');
    expect(text(root.querySelector('[data-look-caption]')!)).toContain('Mận');
    root.querySelector<HTMLButtonElement>('[data-look-done]')!.click();
    await flush();
    expect(root.querySelector('[data-look-panel]')).toBeNull();
    delete document.documentElement.dataset['palette'];
  });
});

describe('settings: inside the parts', () => {
  it('UX-4: unblocking with a session that has ended leads to sign-in', async () => {
    const go = vi.fn();
    mountSettings(root, api({ blocks: vi.fn(async () => ok([{ id: 'ba', displayName: 'Chú Ba' }])), unblock: vi.fn(async () => fail('unauthorized', 401)) }), go, undefined, undefined, fakeNav('/settings/privacy'));
    await flush();
    click(root.querySelector('[data-blocked="ba"] button')!);
    await flush();
    expect(go).toHaveBeenCalledWith('/sign-in?next=%2Fsettings%2Fprivacy');
  });

  it('SET-8: lists blocked people under Quyền riêng tư, and unblocks one', async () => {
    const unblock = vi.fn(async () => ok(undefined));
    mountSettings(root, api({ blocks: vi.fn(async () => ok([{ id: 'ba', displayName: 'Chú Ba' }])), unblock }), vi.fn(), undefined, undefined, fakeNav('/settings/privacy'));
    await flush();
    const row = root.querySelector('[data-part="privacy"] [data-blocked="ba"]')!;
    expect(text(row)).toContain('Chú Ba');
    row.querySelector('button')!.click();
    await flush();
    expect(unblock).toHaveBeenCalledWith('ba');
    expect(root.querySelector('[data-blocked="ba"]')).toBeNull();
    expect(root.querySelector('[data-blocked-none]')).not.toBeNull();
  });

  it('SET-13: shows the Gom ID and copies the friend link from Hồ sơ', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings/profile'));
    await flush();
    const part = root.querySelector('[data-part="profile"]')!;
    expect(text(part)).toContain('@mom');
    expect(text(part.querySelector('[data-friend-link]')!)).toBe(`${location.origin}/add/mom`);
    part.querySelector<HTMLButtonElement>('[data-copy-link]')!.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/add/mom`);
    expect(text(part)).toContain('Đã sao chép');
  });

  it('SET-8: keeps deleting the account closed until it is asked for', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    const zone = root.querySelector<HTMLDetailsElement>('[data-delete-zone]')!;
    expect(zone.open).toBe(false);
    expect(text(zone.querySelector('summary')!)).toBe('Xóa tài khoản…');
  });

  it('SET-1: goes back to the same part after changing the language', async () => {
    const go = vi.fn();
    mountSettings(root, api({ setLanguage: vi.fn(async () => ok(undefined)) }), go, undefined, undefined, fakeNav('/settings/appearance'));
    await flush();
    const english = root.querySelector<HTMLInputElement>('input[name="language"][value="en"]')!;
    english.checked = true;
    english.dispatchEvent(new Event('change'));
    await flush();
    expect(go).toHaveBeenCalledWith('/settings/appearance');
  });
});

describe('settings: sign-in closed to new devices', () => {
  const card = () => root.querySelector<HTMLElement>('[data-part="account"] [data-sign-in-closed]');

  it('ACC-6: says nothing about it while sign-in is open', async () => {
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me, signInClosed: false })) }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(card()).toBeNull();
  });

  it('ACC-6: says it when closed, and opens it again with one button', async () => {
    const reopenSignIn = vi.fn(async () => ok(undefined));
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me, signInClosed: true })), reopenSignIn }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(text(card()!)).toContain('thiết bị mới đang không đăng nhập được');
    fill(card()!, 'input[name="reopen-password"]', 'my long password');
    card()!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(reopenSignIn).toHaveBeenCalledWith('my long password');
    expect(card()).toBeNull();
  });

  it('ACC-6: keeps it on screen and says why when it could not be opened', async () => {
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me, signInClosed: true })), reopenSignIn: vi.fn(async () => fail('network', 0)) }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    fill(card()!, 'input[name="reopen-password"]', 'my long password');
    card()!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(card()).not.toBeNull();
    expect(card()!.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('settings: two-step sign-in', () => {
  const key = { key: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', uri: 'otpauth://totp/Gom:mom?secret=GEZD', qr: 'data:image/png;base64,AAAA' };
  const card = () => root.querySelector<HTMLElement>('[data-part="account"] [data-two-step]')!;
  const fillCard = (code: string, password: string) => {
    fill(card(), 'input[name="code"]', code);
    fill(card(), 'input[name="two-step-password"]', password);
    // The card that is on has two acts and no submit button: turning off is its own button.
    const off = card().querySelector<HTMLButtonElement>('[data-two-step-turn-off]');
    if (off !== null) off.click(); else card().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };

  it.each([[false, '15'], [true, '10']])('ACC-5: under a new password says how long it must be (two-step on: %s)', async (twoStep, least) => {
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me, twoStep })) }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(text(root.querySelector('[data-part="account"] form[data-password]')!)).toContain(`Ít nhất ${least} ký tự`);
  });

  it('ACC-5: says to change the password first when two-step cannot be turned off with it', async () => {
    const twoStepOff = vi.fn(async () => fail('password_short_for_two_step_off'));
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me, twoStep: true })), twoStepOff }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    fillCard('123456', 'twelve chars');
    await flush();
    expect(text(card())).toContain('đổi sang mật khẩu ít nhất 15 ký tự');
    expect(card().dataset['twoStep']).toBe('on');
  });

  it('ACC-11: explains it while off, then shows the QR code (open) and the key in fours on a computer, and turns on with a code and the password', async () => {
    const twoStepOn = vi.fn(async () => ok({ backupCode: 'AAAABBBBCCCCDDDDEEEEFFF' }));
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me })), twoStepNew: vi.fn(async () => ok(key)), twoStepOn }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(card().dataset['twoStep']).toBe('off');
    expect(text(card())).toContain('Google Authenticator');
    card().querySelector<HTMLButtonElement>('[data-two-step-start]')!.click();
    await flush();
    expect(card().dataset['twoStep']).toBe('setup');
    expect(card().querySelector<HTMLImageElement>('[data-two-step-qr]')!.getAttribute('src')).toBe(key.qr);
    expect(text(card().querySelector('[data-two-step-key]')!)).toBe('GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ');
    expect(card().querySelector<HTMLDetailsElement>('[data-two-step-qr-box]')!.open).toBe(true);
    expect(card().querySelector('[data-two-step-app]')).toBeNull();   // the app is on another device
    fillCard('123 456', 'my password');
    await flush();
    expect(twoStepOn).toHaveBeenCalledWith(key.key, '123 456', 'my password');
    expect(card().dataset['twoStep']).toBe('on');
    expect(text(card().querySelector('[data-two-step-status]')!)).toBe('Đã bật xác minh hai bước.');
  });

  it('ACC-11: on a phone opens the authenticator app first, with the QR code (for another phone) folded away and the key still shown', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === '(pointer: coarse)', media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      mountSettings(root, api({ me: vi.fn(async () => ok({ ...me })), twoStepNew: vi.fn(async () => ok(key)) }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
      await flush();
      card().querySelector<HTMLButtonElement>('[data-two-step-start]')!.click();
      await flush();
      const app = card().querySelector<HTMLAnchorElement>('[data-two-step-app]')!;
      expect(app.getAttribute('href')).toBe(key.uri);
      const box = card().querySelector<HTMLDetailsElement>('[data-two-step-qr-box]')!;
      expect(box.open).toBe(false);
      expect(text(box.querySelector('summary')!)).toBe('Dùng điện thoại khác? Quét mã QR');
      expect(app.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();   // the app comes before the code
      expect(text(card().querySelector('[data-two-step-key]')!)).toContain('GEZD');
    } finally { window.matchMedia = real; }
  });

  it('ACC-11: keeps the key on screen with the reason when the code is wrong', async () => {
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me })), twoStepNew: vi.fn(async () => ok(key)), twoStepOn: vi.fn(async () => fail('invalid_code', 400)) }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    card().querySelector<HTMLButtonElement>('[data-two-step-start]')!.click();
    await flush();
    fillCard('000000', 'my password');
    await flush();
    expect(card().dataset['twoStep']).toBe('setup');
    expect(text(card().querySelector('[role="alert"]')!)).toContain('Mã không đúng');
  });

  it('ACC-11: turns off with a code and the password when on', async () => {
    const twoStepOff = vi.fn(async () => ok(undefined));
    mountSettings(root, api({ me: vi.fn(async () => ok({ ...me, twoStep: true })), twoStepOff }), vi.fn(), undefined, undefined, fakeNav('/settings/account'));
    await flush();
    expect(card().dataset['twoStep']).toBe('on');
    fillCard('654321', 'my password');
    await flush();
    expect(twoStepOff).toHaveBeenCalledWith('654321', 'my password');
    expect(card().dataset['twoStep']).toBe('off');
    expect(text(card().querySelector('[data-two-step-status]')!)).toBe('Đã tắt xác minh hai bước.');
  });
});
