import { beforeEach, describe, expect, it, vi as spy } from 'vitest';
import type { User } from '../Scripts/api.js';
import { fakeApi, flush, ok } from './helpers.js';
import { mountJoin } from '../Scripts/pages/join.js';
import { mountSettings } from '../Scripts/pages/settings.js';
import { mountSignIn } from '../Scripts/pages/signin.js';
import { mountSignUp } from '../Scripts/pages/signup.js';
import { mountWaiting } from '../Scripts/pages/waiting.js';
import { mountReset } from '../Scripts/pages/reset.js';
import { mountWelcome } from '../Scripts/pages/welcome.js';
import { helpDevice, mountHelp } from '../Scripts/pages/help.js';
import { en } from '../Scripts/strings/en.js';
import { vi } from '../Scripts/strings/vi.js';

let root: HTMLElement;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement('main');
  document.body.append(root);
});

describe('the help page folds the other devices', () => {
  it('PLT-31: opens the part for this device and leaves the others closed, all in the page', () => {
    mountHelp(root, 'android');
    const open = (d: string) => root.querySelector<HTMLDetailsElement>(`[data-help-part="${d}"] details`)!.open;
    expect([open('android'), open('web'), open('linux'), open('iphone')]).toEqual([true, false, false, false]);
  });
});

const parts = () => [...root.querySelectorAll('[data-help-part]')].map((p) => p.getAttribute('data-help-part'));
const nav = (userAgent: string, platform = 'Linux x86_64', maxTouchPoints = 0) => ({ userAgent, platform, maxTouchPoints });

describe('the setup guide', () => {
  it('PLT-31: puts the part for this device first and marks it, then the others', () => {
    mountHelp(root, 'android');
    expect(parts()).toEqual(['android', 'web', 'linux', 'iphone']);
    expect(root.querySelectorAll('[data-this-device]')).toHaveLength(1);
    expect(root.querySelector('[data-help-part="android"] [data-this-device]')?.textContent).toContain('Máy này');
    root.replaceWith(root = document.createElement('main'));
    document.body.append(root);
    mountHelp(root, 'iphone');
    expect(parts()).toEqual(['iphone', 'web', 'linux', 'android']);
  });

  it('PLT-31: tells Android app users to let Gom use the battery without limits, and iPhone users to add Gom to the Home Screen first', () => {
    mountHelp(root, 'web');
    expect(root.querySelector('[data-help-part="android"]')?.textContent).toContain('Pin › Không hạn chế');
    expect(root.querySelector('[data-help-part="iphone"]')?.textContent).toContain('Thêm vào MH chính');
    expect(root.querySelector('[data-help-part="web"]')?.textContent).toContain('Micrô');
  });

  it('PLT-31: knows the Android app by its name in the user agent, in a web view with no bridge', () => {
    expect(helpDevice(false, nav('Mozilla/5.0 (Linux; Android 16; wv) Chrome/140 Mobile Safari/537.36 GomAndroid'))).toBe('android');
  });

  // no requirement: a helper whose result other tests check
  it('knows the app, an iPhone, an iPad that says it is a Mac, and any other browser', () => {
    expect(helpDevice(true, nav('Mozilla/5.0 (Linux; Android 15)'))).toBe('android');
    expect(helpDevice(false, nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'))).toBe('iphone');
    expect(helpDevice(false, nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5))).toBe('iphone');
    expect(helpDevice(false, nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0))).toBe('web');
    expect(helpDevice(false, nav('Mozilla/5.0 (Linux; Android 15) Chrome/140'))).toBe('web');
    expect(helpDevice(false, nav('Mozilla/5.0 (X11; Linux x86_64) Chrome/140'))).toBe('linux');
    expect(helpDevice(false, nav('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/140'))).toBe('web');
  });

  // no requirement: a helper whose result other tests check
  it('has as many steps in English as in Vietnamese', () => {
    for (const d of ['android', 'web', 'linux', 'iphone'] as const) expect(en.help[d].items).toHaveLength(vi.help[d].items.length);
  });

  it('PLT-31: is linked from every page before signing in, the waiting page and the welcome page, and from Settings', async () => {
    const pages: [string, (host: HTMLElement) => void][] = [
      ['sign-in', (host) => mountSignIn(host, fakeApi(), spy.fn())],
      ['sign-up', (host) => mountSignUp(host, fakeApi({ signUpOpen: spy.fn(async () => ok({ open: true })) }), spy.fn())],
      ['join', (host) => mountJoin(host, fakeApi({ peekInvite: spy.fn(async () => ok({ invitedBy: 'An' })) }), spy.fn(), 'token')],
      ['waiting', (host) => mountWaiting(host, fakeApi(), spy.fn(), { standing: 'pending' } as User, spy.fn())],
      ['welcome', (host) => mountWelcome(host, fakeApi(), spy.fn(), null)],
      ['reset', (host) => mountReset(host, fakeApi({ peekReset: spy.fn(async () => ok({ gomId: 'mom' })) }), spy.fn(), 'token')],
    ];
    for (const [name, mount] of pages) {
      const host = document.createElement('main');
      document.body.append(host);
      mount(host);
      await flush();
      expect(host.querySelector('a[data-help-link]')?.getAttribute('href'), name).toBe('/help');
    }
    // from Settings it leads back to Settings
    const settings = document.createElement('main');
    document.body.append(settings);
    mountSettings(settings, fakeApi({ me: spy.fn(async () => ok({ id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false })), sessions: spy.fn(async () => ok([])), blocks: spy.fn(async () => ok([])) }), spy.fn());
    await flush();
    expect(settings.querySelector('a[data-help-link]')?.getAttribute('href')).toBe('/help?from=settings');
    expect(settings.querySelector('a[data-policy-link]')?.getAttribute('href')).toBe('/privacy?from=settings');
  });

  it('PLT-31: leads back to Settings when it was opened from there, else to the start of Gom', () => {
    history.replaceState(null, '', '/help?from=settings');
    try {
      mountHelp(root, 'android');
      for (const sel of ['[data-home-top]', '[data-home]', '.policy-home']) expect(root.querySelector(sel)!.getAttribute('href')).toBe('/settings');
      expect(root.querySelector('[data-home]')!.textContent).toContain('Về Cài đặt');
    } finally { history.replaceState(null, '', '/'); }
    mountHelp(document.createElement('div'), 'android');
    const other = document.createElement('div'); document.body.append(other);
    mountHelp(other, 'android');
    expect(other.querySelector('[data-home]')!.getAttribute('href')).toBe('/');
  });
});

describe('the Linux part of the setup guide', () => {
  it('PLT-31: comes first, open and marked, on a Linux computer, with the commands and a link to the latest release', () => {
    mountHelp(root, 'linux', 'https://github.com/quaint666/gom');
    expect(parts()[0]).toBe('linux');
    expect(root.querySelector<HTMLDetailsElement>('[data-help-part="linux"] details')!.open).toBe(true);
    expect(root.querySelector('[data-help-part="linux"] [data-this-device]')).not.toBeNull();
    const text = root.querySelector('[data-help-part="linux"]')!.textContent!;
    expect(text).toContain('sudo apt install ./gom-desktop_*.deb');
    expect(text).toContain('sudo dnf install ./gom-desktop-*.rpm');
    const link = root.querySelector<HTMLAnchorElement>('[data-linux-download]')!;
    expect(link.getAttribute('href')).toBe('https://quaint666.github.io/gom/');
    expect(link.getAttribute('rel')).toBe('noopener');
  });
  it('PLT-31: offers no link when no source is configured, and is closed on other devices', () => {
    mountHelp(root, 'web');
    expect(root.querySelector('[data-linux-download]')).toBeNull();
    expect(root.querySelector<HTMLDetailsElement>('[data-help-part="linux"] details')!.open).toBe(false);
  });
});
