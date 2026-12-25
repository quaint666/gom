import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Encryption } from '../Scripts/keys-gate.js';
import * as flow from '../Scripts/keys/flow.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, flush, ok } from './helpers.js';
import { server, set, user } from './keys-fake.js';

const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };

async function page(at: string, on = true, over: Record<string, unknown> = {}, keyless = false) {
  const s = server();
  const { first, recoveryKey } = await set(s);
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const api = fakeApi({ ...s.api, me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])), blocks: vi.fn(async () => ok([])), pushState: vi.fn(async () => fail('unknown', 404)), ...over } as unknown as Parameters<typeof fakeApi>[0]);
  const go = vi.fn();
  const n: SettingsNav & { at: string } = { at, path: () => n.at, push: (p) => { n.at = p; }, replace: (p) => { n.at = p; }, onPop: () => undefined };
  if (keyless) first.kept.clear();
  const openChats = vi.fn();
  const encryption: Encryption = { store: first.store, load: () => Promise.resolve(flow), inApp: false, replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.reject(new Error('unused')), open: openChats };
  mountSettings(root, api, go, undefined, undefined, n, undefined, false, undefined, on ? encryption : undefined);
  await flush();
  return { root, go, s, kept: first.kept, recoveryKey, nav: n, openChats };
}
const q = <T extends Element = HTMLElement>(root: HTMLElement, selector: string) => root.querySelector<T>(selector)!;
function type(root: HTMLElement, selector: string, value: string): void {
  const input = q<HTMLInputElement>(root, selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const submit = (root: HTMLElement, selector: string) => q(root, selector).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const says = (root: HTMLElement, text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => { document.body.replaceChildren(); });

describe('Settings and the keys', () => {
  it('E2E-12: with encryption off there is no row, and its address is the menu', async () => {
    const { root, nav } = await page('/settings/encryption', false);
    expect(root.querySelector('[data-section-link="encryption"]')).toBeNull();
    expect(nav.at).toBe('/settings');
    expect(root.textContent).not.toContain(say.keys.title);
  });

  it('E2E-17: says when the recovery key was set up', async () => {
    const { root } = await page('/settings/encryption');
    expect(root.querySelector('[data-section-link="encryption"]')).not.toBeNull();
    await says(root, say.keys.since(new Date('2026-12-23T00:00:00Z').toLocaleDateString(say.locale)));
  });

  it('E2E-17: checking a typed key says whether it is the one, and sends no change', async () => {
    const { root, s, recoveryKey } = await page('/settings/encryption');
    await says(root, say.keys.checkLabel);
    const before = s.sent.length;
    type(root, '#check-key', Array(16).fill('0000').join('-'));
    await tick();
    submit(root, '[data-check-key]');
    await says(root, say.keys.checkWrong);
    type(root, '#check-key', recoveryKey);
    await tick();
    submit(root, '[data-check-key]');
    await says(root, say.keys.checkRight);
    expect(s.sent).toHaveLength(before);
  });

  it('E2E-17: a new key asks for the password, is shown and proved, then replaces the old one', async () => {
    const { root, s } = await page('/settings/encryption');
    await says(root, say.keys.changeTitle);
    type(root, '#change-password', 'right');
    await tick();
    submit(root, '[data-change-key]');
    await vi.waitFor(() => expect(root.querySelector('.recovery')).not.toBeNull());
    const key = [...root.querySelectorAll('.recovery span')].map((e) => e.textContent).join('');
    expect(s.sent.some((x) => x.call === 'newBackup')).toBe(false);
    q(root, '[data-saved]').click();
    await vi.waitFor(() => expect(root.querySelector('#last-four')).not.toBeNull());
    type(root, '#last-four', key.slice(-4));
    await tick();
    submit(root, '[data-confirm]');
    await says(root, say.keys.changed);
    expect(s.sent.filter((x) => x.call === 'newBackup')).toHaveLength(1);
  });

  it('E2E-15: signing out wipes this person\'s keys', async () => {
    const { root, go, kept } = await page('/settings', true, { signOut: vi.fn(async () => ok(undefined)) });
    q(root, '[data-signout]').click();
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in'));
    expect(kept.size).toBe(0);
  });

  it('E2E-15: deleting the account wipes this person\'s keys', async () => {
    const { root, go, kept } = await page('/settings/account', true, { deleteAccount: vi.fn(async () => ok(undefined)) });
    type(root, '#delete-confirm', 'mom');
    type(root, 'input[name="delete-password"]', 'secret one');
    await flush();
    submit(root, '[data-delete-account]');
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in'));
    expect(kept.size).toBe(0);
  });

  it('E2E-15: a sign-out that fails keeps them', async () => {
    const { root, go, kept } = await page('/settings', true, { signOut: vi.fn(async () => fail('network', 0)) });
    q(root, '[data-signout]').click();
    await flush();
    expect(go).not.toHaveBeenCalled();
    expect(kept.size).toBe(1);
  });

  it('E2E-17: a wrong password keeps the same new key for the next try', async () => {
    const { root, s } = await page('/settings/encryption');
    await says(root, say.keys.changeTitle);
    const shownKey = () => [...root.querySelectorAll('.recovery span')].map((e) => e.textContent).join('');
    const prove = async () => {
      const key = shownKey();
      q(root, '[data-saved]').click();
      await vi.waitFor(() => expect(root.querySelector('#last-four')).not.toBeNull());
      type(root, '#last-four', key.slice(-4));
      await tick();
      submit(root, '[data-confirm]');
      return key;
    };
    const ask = async (password: string) => { type(root, '#change-password', password); await tick(); submit(root, '[data-change-key]'); await vi.waitFor(() => expect(root.querySelector('.recovery')).not.toBeNull()); };
    await ask('wrong');
    const first = await prove();
    await vi.waitFor(() => expect(root.querySelector('#change-password')).not.toBeNull());
    await ask('right');
    expect(shownKey()).toBe(first);
    await prove();
    await says(root, say.keys.changed);
    expect(s.sent.filter((x) => x.call === 'newBackup')).toHaveLength(2);
  });

  it('E2E-18: a recovery key typed where the password belongs is not sent from Settings', async () => {
    const { root, s, recoveryKey } = await page('/settings/encryption');
    await says(root, say.keys.changeTitle);
    type(root, '#change-password', recoveryKey);
    await tick();
    submit(root, '[data-change-key]');
    await says(root, say.keys.notPassword);
    expect(root.querySelector('.recovery')).toBeNull();
    expect(s.sent.filter((x) => x.call === 'newBackup')).toHaveLength(0);
  });

  it('E2E-23: on a device that put the key off, Settings says so and leads to where it is typed', async () => {
    const { root, openChats } = await page('/settings/encryption', true, {}, true);
    await says(root, say.keys.noneOnDevice);
    expect(root.querySelector('[data-change-key]')).toBeNull();
    q(root, '[data-enter-key]').click();
    expect(openChats).toHaveBeenCalled();
  });

  it('E2E-24: keys replaced while a new recovery key was on screen: said that it is not in use, until acknowledged', async () => {
    const { root, s } = await page('/settings/encryption', true, { newBackup: vi.fn(async () => fail('keys_changed', 409)) });
    await says(root, say.keys.changeTitle);
    type(root, '#change-password', 'right');
    await tick();
    submit(root, '[data-change-key]');
    await vi.waitFor(() => expect(root.querySelector('.recovery')).not.toBeNull());
    const key = [...root.querySelectorAll('.recovery span')].map((e) => e.textContent).join('');
    q(root, '[data-saved]').click();
    await vi.waitFor(() => expect(root.querySelector('#last-four')).not.toBeNull());
    type(root, '#last-four', key.slice(-4));
    await tick();
    submit(root, '[data-confirm]');
    await says(root, say.keys.unused);
    q(root, '[data-understood]').click();
    await vi.waitFor(() => expect(root.textContent).not.toContain(say.keys.unused));
    expect(s.sent.filter((x) => x.call === 'newBackup')).toHaveLength(0);
  });
});
