import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDesktop, type DesktopPort } from '../Scripts/desktop.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { fail, fakeApi, flush, ok, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };
const api = () => fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])), blocks: vi.fn(async () => ok([])), pushState: vi.fn(async () => fail('unknown', 404)) });
const nav = (at: string): SettingsNav => ({ path: () => at, push: vi.fn(), replace: vi.fn(), onPop: vi.fn() });

function fakeApp() {
  const sent: Array<Record<string, unknown>> = [];
  const port: DesktopPort = { postMessage: (m) => { sent.push(JSON.parse(m) as Record<string, unknown>); }, onmessage: null };
  return { port, sent, say: (m: object) => port.onmessage?.({ data: JSON.stringify(m) }) };
}
const mount = async (at = '/settings/notifications') => {
  const app = fakeApp();
  const desktop = createDesktop(app.port);
  mountSettings(root, api(), vi.fn(), undefined, desktop.pusher, nav(at), { version: '3.4.0', appVersion: () => desktop.appVersion(), source: '', reload: vi.fn() }, false, desktop);
  await flush();
  return { app, desktop };
};
const pick = (name: string, value: string) => { const r = root.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); };

describe('settings: notifications in the desktop app', () => {
  it('PLT-12: shows the desktop card in place of the browser\'s, with no word about a push service', async () => {
    await mount();
    expect(root.querySelector('[data-desktop]')).not.toBeNull();
    expect(root.querySelector('[data-push]')).toBeNull();
    expect(root.querySelector('[data-push-unsupported]')).toBeNull();
    expect(text(root)).toContain('Hiện thông báo tin nhắn mới trên máy tính này');
  });

  it('PLT-12: turns the notifications off and on, asking the app', async () => {
    const { app } = await mount();
    const on = root.querySelector<HTMLInputElement>('[data-desktop-switch]')!;
    expect(on.checked).toBe(true);
    on.checked = false;
    on.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(app.sent.at(-1)).toEqual({ t: 'set', notifications: false });
    expect(root.querySelector<HTMLInputElement>('[data-desktop-switch]')!.checked).toBe(false);
    expect(root.querySelector('[data-desktop-level]')).toBeNull();   // how much they say has nothing to say while they are off
  });

  it('PLT-12: chooses how much a notification says, and shows what it will look like', async () => {
    const { app } = await mount();
    expect(root.querySelector('[data-desktop-preview] b')!.textContent).toBe('Minh · Gia đình');
    expect(root.querySelector('[data-desktop-preview] small')!.textContent).toBe('ăn cơm chưa con?');
    pick('desktop-level', 'nothing');
    await flush();
    expect(app.sent.at(-1)).toEqual({ t: 'set', level: 'nothing' });
    expect(root.querySelector('[data-desktop-preview] b')!.textContent).toBe('Gom');
  });

  it('PLT-12: chooses what closing the window does, and says what that means', async () => {
    const { app } = await mount();
    expect(text(root.querySelector('[data-desktop-close]')!)).toContain('khay hệ thống');
    pick('desktop-close', 'quit');
    await flush();
    expect(app.sent.at(-1)).toEqual({ t: 'set', closeToTray: false });
    expect(text(root.querySelector('[data-desktop-close]')!)).toContain('Đóng cửa sổ là thoát');
  });

  it('PLT-12: follows a choice the app changed itself (the tray menu), without being asked', async () => {
    const { app } = await mount();
    app.say({ t: 'settings', notifications: true, level: 'name', closeToTray: false });
    await flush();
    expect(root.querySelector<HTMLInputElement>('input[name="desktop-level"][value="name"]')!.checked).toBe(true);
    expect(root.querySelector<HTMLInputElement>('input[name="desktop-close"][value="quit"]')!.checked).toBe(true);
  });

  it('SET-1: says in the menu how notifications are set, and the app\'s version beside the server\'s', async () => {
    const { app } = await mount('/settings');
    app.say({ t: 'hello', v: 1, app: '3.4.0', notifications: true, level: 'words', closeToTray: true });
    await flush();
    const row = root.querySelector('[data-section="notifications"], a[href="/settings/notifications"]');
    expect(row).not.toBeNull();
    expect(text(row!)).toContain('Bật · Hiện nội dung tin nhắn');
    expect(text(root)).toContain('ứng dụng 3.4.0');
  });

  it('PLT-12: leaves the browser\'s card alone when there is no desktop app', async () => {
    mountSettings(root, api(), vi.fn(), undefined, undefined, nav('/settings/notifications'));
    await flush();
    expect(root.querySelector('[data-desktop]')).toBeNull();
    expect(root.querySelector('[data-push-unsupported]')).not.toBeNull();
  });
});

describe('settings: starting Gom at sign-in in the desktop app', () => {
  const login = () => root.querySelector<HTMLInputElement>('[data-desktop-login-switch]');
  it('PLT-12: shows nothing about it for an app that does not offer it', async () => {
    await mount();
    expect(login()).toBeNull();
  });
  it('PLT-19: shows the choice once the app says it has one, and asks the app when it is changed', async () => {
    const { app } = await mount();
    app.say({ t: 'settings', notifications: true, level: 'words', closeToTray: true, startAtLogin: false });
    await flush();
    const box = login()!;
    expect(box.checked).toBe(false);
    expect(text(root)).toContain('Mở Gom khi tôi đăng nhập');
    expect(text(root)).toContain('khay hệ thống, không mở cửa sổ');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.sent).toContainEqual({ t: 'set', startAtLogin: true });
  });
  it('PLT-19: says the window opens when closing the window quits', async () => {
    const { app } = await mount();
    app.say({ t: 'settings', notifications: true, level: 'words', closeToTray: false, startAtLogin: true });
    await flush();
    expect(login()!.checked).toBe(true);
    expect(text(root)).toContain('mở cửa sổ');
    expect(text(root)).not.toContain('không mở cửa sổ');
  });
});
