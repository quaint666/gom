import { options } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, Result } from '../Scripts/api.js';
import { newIdentity } from '../Scripts/keys/crypto.js';
import * as flow from '../Scripts/keys/flow.js';
import { gateChats, type Encryption } from '../Scripts/keys-gate.js';
import { say } from '../Scripts/say.js';
import { browser, no, ok, server, set, user } from './keys-fake.js';
import { outboxStore } from '../Scripts/typed.js';

const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, standing: 'member' as const };

function open(s = server(), b = browser(), extra: { inApp?: boolean; store?: Encryption['store']; showing?: Encryption['showing'] } = {}, who: Result<typeof me> = ok(me)) {
  const root = document.createElement('div');
  document.body.append(root);
  const api = { ...s.api, me: vi.fn(() => Promise.resolve(who)), signOut: vi.fn(() => Promise.resolve(ok(undefined))) } as unknown as Api;
  const mount = vi.fn((el: HTMLElement, _keysMissing?: () => void) => { el.textContent = 'chats'; });
  const go = vi.fn();
  const openChats = vi.fn();
  gateChats(root, { store: extra.store ?? b.store, load: () => Promise.resolve(flow), inApp: extra.inApp ?? false, replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.reject(new Error('unused')), showing: extra.showing, open: openChats }, api, go, mount);
  return { root, api, mount, go, s, b, openChats };
}

const q = <T extends Element = HTMLElement>(root: HTMLElement, selector: string) => root.querySelector<T>(selector)!;
const shown = (root: HTMLElement, selector: string) => vi.waitFor(() => { expect(root.querySelector(selector)).not.toBeNull(); });
const click = (root: HTMLElement, selector: string) => q(root, selector).click();
function type(root: HTMLElement, selector: string, value: string): void {
  const input = q<HTMLInputElement>(root, selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const submit = (root: HTMLElement, selector: string) => q(root, selector).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const keyOn = (root: HTMLElement) => [...root.querySelectorAll('.recovery span')].map((e) => e.textContent).join('-');
const tick = () => new Promise((r) => setTimeout(r, 0));

/** From the key on screen to the box for its last four characters, and those typed in. */
async function proveSaved(root: HTMLElement, last = keyOn(root).slice(-4)): Promise<void> {
  click(root, '[data-saved]');
  await shown(root, '#last-four');
  type(root, '#last-four', last);
  await tick();
  submit(root, '[data-confirm]');
}

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

/** A browser that can keep a password for the page (Chromium). */
const withManager = () => {
  const stored: { id: string }[] = [];
  vi.stubGlobal('PasswordCredential', class { constructor(public data: { id: string }) { } });
  vi.stubGlobal('navigator', { ...navigator, credentials: { store: (c: { data: { id: string } }) => { stored.push(c.data); return Promise.resolve(); } } });
  return stored;
};

describe('the recovery key before the chats', () => {
  it('E2E-12: with encryption off the chats open at once and nothing is asked', () => {
    const root = document.createElement('div');
    const api = { me: vi.fn() } as unknown as Api;
    const mount = vi.fn();
    gateChats(root, undefined, api, vi.fn(), mount);
    expect(mount).toHaveBeenCalledWith(root);
    expect(api.me).not.toHaveBeenCalled();
  });

  it('E2E-13: a member without keys is shown the key, and the chats stay shut', async () => {
    const { root, mount } = open();
    await shown(root, '.recovery');
    expect(keyOn(root)).toMatch(/^([0-9A-Z]{4}-){15}[0-9A-Z]{4}$/);
    expect(mount).not.toHaveBeenCalled();
  });

  it('E2E-13: a wrong last group keeps them shut and sends nothing', async () => {
    const { root, mount, s } = open();
    await shown(root, '.recovery');
    await proveSaved(root, 'ZZZ0');
    await shown(root, '[role="alert"]');
    // Nothing is under way either: a send would have turned the button off at once.
    expect(q<HTMLButtonElement>(root, '[data-confirm] button').disabled).toBe(false);
    expect(mount).not.toHaveBeenCalled();
    expect(s.sent).toHaveLength(0);
  });

  it('E2E-13: the right last group finishes, and the chats open', async () => {
    const { root, mount, s } = open();
    await shown(root, '.recovery');
    await proveSaved(root);
    await vi.waitFor(() => expect(mount).toHaveBeenCalled());
    expect(s.accountKey).not.toBeNull();
    expect(root.textContent).toBe('chats');
  });

  it('E2E-13: the key can be looked at again before it is proved', async () => {
    const { root } = open();
    await shown(root, '.recovery');
    const key = keyOn(root);
    click(root, '[data-saved]');
    await shown(root, '[data-back]');
    click(root, '[data-back]');
    await shown(root, '.recovery');
    expect(keyOn(root)).toBe(key);
  });

  it('E2E-3: the key can be copied or downloaded, and the screen says Gom never asks for it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { root } = open();
    await shown(root, '.recovery');
    click(root, '[data-copy]');
    expect(writeText).toHaveBeenCalledWith(keyOn(root));
    const link = q<HTMLAnchorElement>(root, 'a[data-download]');
    expect(link.download).not.toBe('');
    expect(decodeURIComponent(link.href)).toContain(keyOn(root));
    expect(root.textContent).toContain(say.keys.neverAsks);
  });

  it('E2E-3: the password manager is offered the key under a name that is not the sign-in\'s', async () => {
    withManager();
    const { root } = open();
    await shown(root, '.recovery');
    const name = q<HTMLInputElement>(root, '[data-password-manager] input[autocomplete="username"]');
    const secret = q<HTMLInputElement>(root, '[data-password-manager] input[autocomplete="new-password"]');
    expect(name.value).toContain(say.keys.managerName('mom').slice(0, -1));
    expect(name.value).not.toBe('mom');
    expect(secret.value).toBe(keyOn(root));
  });

  it('E2E-3: the saved name carries the date and time the key was made, so an older one is not written over', async () => {
    const stored = withManager();
    const made = new Date(2026, 11, 24, 17, 5, 9);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(made);
    const { root } = open();
    await shown(root, '.recovery');
    vi.setSystemTime(new Date(2026, 11, 25, 8, 0, 0));
    submit(root, '[data-password-manager]');
    expect(stored.map((c) => c.id)).toEqual([say.keys.managerName('mom', made.toLocaleString(say.locale))]);
    expect(stored[0]!.id).toContain('2026');
  });

  it('E2E-3: in the Linux app, which has no password manager, there is no button to save to one', async () => {
    withManager();
    vi.stubGlobal('gomDesktop', { postMessage: () => undefined });
    const { root } = open();
    await shown(root, '.recovery');
    expect(root.querySelector('[data-password-manager]')).toBeNull();
    expect(root.textContent).toContain(say.keys.managerByHand);
  });

  it('E2E-3: a browser that cannot save it shows no button and says to copy it in by hand', async () => {
    const { root } = open();
    await shown(root, '.recovery');
    expect(root.querySelector('[data-password-manager]')).toBeNull();
    expect(root.textContent).toContain(say.keys.managerByHand);
  });

  // no requirement: the Android app cannot save a file made by the page
  it('offers no download inside the Android app', async () => {
    const { root } = open(server(), browser(), { inApp: true });
    await shown(root, '.recovery');
    expect(root.querySelector('[data-download]')).toBeNull();
  });

  it('E2E-14: on a new device a wrong key is said, and the right one opens the chats', async () => {
    const s = server();
    const { recoveryKey } = await set(s);
    const { root, mount } = open(s);
    await shown(root, '#recovery-key');
    type(root, '#recovery-key', Array(16).fill('0000').join('-'));
    await tick();
    submit(root, '[data-enter]');
    await shown(root, '[role="alert"]');
    expect(mount).not.toHaveBeenCalled();
    type(root, '#recovery-key', recoveryKey);
    await tick();
    submit(root, '[data-enter]');
    await vi.waitFor(() => expect(mount).toHaveBeenCalled());
  });

  it('E2E-16: without the key a person starts over: told what is lost, then the password, then a new key', async () => {
    const s = server();
    await set(s);
    const old = s.accountKey;
    const { root, mount } = open(s);
    await shown(root, '[data-lost]');
    click(root, '[data-lost]');
    await shown(root, '#password');
    expect(root.textContent).toContain(say.keys.overNote);
    type(root, '#password', 'wrong');
    await tick();
    submit(root, '[data-over]');
    await shown(root, '.recovery');
    expect(s.accountKey).toBe(old);
    await proveSaved(root);
    await shown(root, '#password');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    type(root, '#password', 'right');
    await tick();
    submit(root, '[data-over]');
    await shown(root, '.recovery');
    await proveSaved(root);
    await vi.waitFor(() => expect(mount).toHaveBeenCalled());
    expect(s.accountKey).not.toBe(old);
  });

  it('E2E-24: keys set up elsewhere while a new key was on screen: said until acknowledged, then the right key is asked', async () => {
    const s = server();
    const { root, mount } = open(s);
    await shown(root, '.recovery');
    await set(s);
    await proveSaved(root);
    await vi.waitFor(() => expect(root.textContent).toContain(say.keys.unused));
    expect(mount).not.toHaveBeenCalled();
    click(root, '[data-understood]');
    await shown(root, '#recovery-key');
  });

  it('E2E-23: the key can be asked for later: the chats open with a way back to the question', async () => {
    const s = server();
    await set(s);
    const b = browser();
    const first = open(s, b);
    await shown(first.root, '[data-later]');
    click(first.root, '[data-later]');
    await vi.waitFor(() => expect(first.mount).toHaveBeenCalled());
    const missing = first.mount.mock.calls[0]![1]!;
    expect(missing).toBeTypeOf('function');

    const again = open(s, b);
    await vi.waitFor(() => expect(again.mount).toHaveBeenCalled());
    expect(again.mount.mock.calls[0]![1]).toBeTypeOf('function');

    again.mount.mock.calls[0]![1]!();
    expect(again.openChats).toHaveBeenCalled();
    const after = open(s, b);
    await shown(after.root, '#recovery-key');
    expect(after.mount).not.toHaveBeenCalled();
  });

  it('E2E-23: a person without keys cannot put the screen off', async () => {
    const { root } = open();
    await shown(root, '.recovery');
    expect(root.querySelector('[data-later]')).toBeNull();
  });

  it('E2E-13: signing out is possible, and opens nothing', async () => {
    const { root, api, go, mount } = open();
    await shown(root, '[data-signout]');
    click(root, '[data-signout]');
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in'));
    expect(api.signOut).toHaveBeenCalled();
    expect(mount).not.toHaveBeenCalled();
  });

  it('E2E-15: signing out from here wipes this person\'s keys', async () => {
    const b = browser();
    await b.store.save({ userId: user, identity: newIdentity(), aside: true });
    // Keys set aside wait for the server, which cannot be asked: the screen offers sign-out while they are still on the device.
    const s = server();
    s.api.keys = () => Promise.resolve(no('server', 500));
    const { root, go } = open(s, b);
    await shown(root, '[data-retry]');
    expect(b.kept.has(user)).toBe(true);
    click(root, '[data-signout]');
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in'));
    expect(b.kept.has(user)).toBe(false);
  });

  it('ACC-27: signing out from here says how many messages are unsent, then removes them', async () => {
    outboxStore('mom').add({ conversation: 'c1', clientId: 'x', body: 'chưa gửi', createdAt: '2026-12-01T09:00:00Z' });
    const { root, api, go } = open();
    await shown(root, '[data-signout]');
    click(root, '[data-signout]');
    await shown(root, '[data-unsent-ask]');
    expect(api.signOut).not.toHaveBeenCalled();
    click(root, '[data-unsent-yes]');
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in'));
    expect(outboxStore('mom').load()).toEqual([]);
  });

  // no requirement: a sign-out the server did not take can be tried again
  it('a sign-out that failed can be tried again from the same screen', async () => {
    const s = server();
    s.api.keys = () => Promise.resolve(no('server', 500));
    const { root, api, go } = open(s);
    vi.mocked(api.signOut).mockResolvedValueOnce(no('network', 0));
    await shown(root, '[data-retry]');
    click(root, '[data-signout]');
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(go).not.toHaveBeenCalled();
    click(root, '[data-signout]');
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in'));
  });

  // no requirement: the plan's Review Focus 5
  it('says so when this browser cannot keep keys', async () => {
    const store = { load: () => Promise.reject(new Error('no')), save: () => Promise.reject(new Error('no')), wipe: () => Promise.resolve(), wipeOthers: () => Promise.resolve() };
    const { root, mount } = open(server(), browser(), { store });
    await vi.waitFor(() => expect(root.textContent).toContain(say.keys.unavailable));
    expect(mount).not.toHaveBeenCalled();
  });

  it('E2E-13: a failed question about who this is keeps the chats shut', async () => {
    const { root, mount, api } = open(server(), browser(), {}, { ok: false, status: 0, error: 'network' });
    await shown(root, '[data-retry]');
    expect(mount).not.toHaveBeenCalled();
    expect(api.me).toHaveBeenCalled();
  });

  // no requirement: a server that cannot be asked
  it('offers to try again when the server cannot be asked, and then goes on', async () => {
    const s = server();
    s.goDown(true);
    const { root } = open(s);
    await shown(root, '[data-retry]');
    s.goDown(false);
    click(root, '[data-retry]');
    await shown(root, '.recovery');
  });

  it('E2E-18: a recovery key typed where the password belongs is not sent', async () => {
    const s = server();
    const { recoveryKey } = await set(s);
    const { root } = open(s);
    await shown(root, '[data-lost]');
    click(root, '[data-lost]');
    await shown(root, '#password');
    type(root, '#password', recoveryKey);
    await tick();
    submit(root, '[data-over]');
    await shown(root, '[role="alert"]');
    expect(root.textContent).toContain(say.keys.notPassword);
    expect(root.querySelector('.recovery')).toBeNull();
    expect(s.sent.filter((x) => x.call === 'startOver')).toHaveLength(0);
  });

  it('E2E-3: the box for the recovery key is filed under the key\'s own name, not the sign-in\'s', async () => {
    const s = server();
    await set(s);
    const { root } = open(s);
    await shown(root, '#recovery-key');
    expect(q<HTMLInputElement>(root, '[data-enter] input[autocomplete="username"]').value).toBe(say.keys.managerName('mom'));
  });

  // no requirement: a failed write is said and the button comes back
  it('says so when the keys cannot be saved', async () => {
    let writes = 0;
    const b = browser();
    const store = { ...b.store, save: () => (writes++, Promise.reject(new Error('full'))) };
    const { root, mount } = open(server(), b, { store });
    await shown(root, '.recovery');
    await proveSaved(root);
    await vi.waitFor(() => expect(root.textContent).toContain(say.keys.unavailable));
    expect(writes).toBe(1);
    expect(mount).not.toHaveBeenCalled();
  });

  // no requirement: a reload would replace the key the person has just written down
  it('holds the page\'s own reload while a new key is on screen', async () => {
    const holds: boolean[] = [];
    const { root, mount } = open(server(), browser(), { showing: (on) => holds.push(on) });
    await shown(root, '.recovery');
    expect(holds.at(-1)).toBe(true);
    await proveSaved(root);
    await vi.waitFor(() => expect(mount).toHaveBeenCalled());
    expect(holds.at(-1)).toBe(false);
  });

});

describe('the chats on a device that already holds the keys', () => {
  // Drawn a moment after a change, as a browser does: the tests' drawing at once runs the gate's first question twice.
  const atOnce = options.debounceRendering;
  beforeEach(() => { options.debounceRendering = (draw) => { queueMicrotask(draw); }; });
  afterEach(() => { options.debounceRendering = atOnce!; });

  const held = async () => {
    const s = server();
    const { first } = await set(s);
    return { s, first };
  };

  it('E2E-124: they are drawn while the server has not answered about the keys', async () => {
    const { s, first } = await held();
    s.api.keys = () => new Promise(() => undefined);
    const { root } = open(s, first);
    await vi.waitFor(() => expect(root.textContent).toBe('chats'));
  });

  it('E2E-124: an answer that bears the keys out leaves them as they are', async () => {
    const { s, first } = await held();
    const asked = vi.spyOn(s.api, 'keys');
    const { mount, openChats } = open(s, first);
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await tick();
    expect(mount).toHaveBeenCalledTimes(1);
    expect(openChats).not.toHaveBeenCalled();
  });

  it('E2E-124: keys that no longer hold have Chats loaded anew, and the key screen takes their place', async () => {
    const { s, first } = await held();
    s.tamper('another-key');
    const before = open(s, first);
    await vi.waitFor(() => expect(before.openChats).toHaveBeenCalled());
    document.body.replaceChildren();

    const after = open(s, first);
    await shown(after.root, '#recovery-key');
    expect(after.mount).not.toHaveBeenCalled();
  });

  it('E2E-124: no answer about the keys leaves the chats up', async () => {
    const { s, first } = await held();
    s.goDown(true);
    const asked = vi.spyOn(s.api, 'keys');
    const { root, openChats } = open(s, first);
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await tick();
    expect(root.textContent).toBe('chats');
    expect(openChats).not.toHaveBeenCalled();
  });

  it('E2E-124: a device this sign-in had to add has Chats loaded anew, to use its keys', async () => {
    const { s, first } = await held();
    for (const device of s.devices.values()) device.bound = false;
    const { openChats } = open(s, first);
    await vi.waitFor(() => expect(openChats).toHaveBeenCalledTimes(1));
    expect([...s.devices.values()][0]!.bound).toBe(true);
  });
});
