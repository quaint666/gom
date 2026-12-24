import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api, Result } from '../Scripts/api.js';
import { newIdentity } from '../Scripts/keys/crypto.js';
import * as flow from '../Scripts/keys/flow.js';
import { gateChats, type Encryption } from '../Scripts/keys-gate.js';
import { say } from '../Scripts/say.js';
import { mountSignIn } from '../Scripts/pages/signin.js';
import { browser, no, ok, server, set, user } from './keys-fake.js';
import { outboxStore } from '../Scripts/typed.js';

const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, standing: 'member' as const };

function open(s = server(), b = browser(), extra: { inApp?: boolean; store?: Encryption['store']; showing?: Encryption['showing'] } = {}, who: Result<typeof me> = ok(me)) {
  const root = document.createElement('div');
  document.body.append(root);
  const api = { ...s.api, me: vi.fn(() => Promise.resolve(who)), signOut: vi.fn(() => Promise.resolve(ok(undefined))) } as unknown as Api;
  const mount = vi.fn((el: HTMLElement) => { el.textContent = 'chats'; });
  const go = vi.fn();
  gateChats(root, { store: extra.store ?? b.store, load: () => Promise.resolve(flow), inApp: extra.inApp ?? false, showing: extra.showing }, api, go, mount);
  return { root, api, mount, go, s, b };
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

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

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
    const { root } = open();
    await shown(root, '.recovery');
    const name = q<HTMLInputElement>(root, '[data-password-manager] input[autocomplete="username"]');
    const secret = q<HTMLInputElement>(root, '[data-password-manager] input[autocomplete="new-password"]');
    expect(name.value).toBe(say.keys.managerName('mom'));
    expect(name.value).not.toBe('mom');
    expect(secret.value).toBe(keyOn(root));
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
    await b.store.save({ userId: user, identity: newIdentity() });
    // The server cannot be asked, so the screen offers sign-out while the keys are still on the device.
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

  // no requirement: the plan's Review Focus 5
  it('says so when this browser cannot keep keys', async () => {
    const store = { load: () => Promise.reject(new Error('no')), save: () => Promise.reject(new Error('no')), wipe: () => Promise.resolve() };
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

describe('the sign-in page', () => {
  it('E2E-18: does not send a recovery key that was typed or filled in as the password', async () => {
    const sent = document.body.dataset['limits']!;
    document.body.dataset['limits'] = JSON.stringify({ ...JSON.parse(sent) as object, encryption: true });
    try {
      const root = document.createElement('div');
      document.body.append(root);
      const signIn = vi.fn(() => Promise.resolve(ok(me)));
      mountSignIn(root, { signIn, signUpOpen: () => Promise.resolve(ok({ open: false })) } as unknown as Api, vi.fn(), null);
      type(root, '#gom-id', 'mom');
      type(root, '#password', Array(16).fill('7KQ2').join('-'));
      await tick();
      submit(root, 'form');
      await shown(root, '[role="alert"]');
      expect(signIn).not.toHaveBeenCalled();
    } finally { document.body.dataset['limits'] = sent; }
  });
});
