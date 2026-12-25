/** Settings › Encryption › "A device was lost or stolen": what it asks, what it shows, and when anything is sent. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Failure, Result } from '../Scripts/api.js';
import type { Encryption } from '../Scripts/keys-gate.js';
import * as flow from '../Scripts/keys/flow.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, flush, ok } from './helpers.js';
import { no, server, set, user } from './keys-fake.js';

const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true, twoStep: false };
const NEW_KEY = Array(16).fill('AB12').join('-');
type Answer = Result<{ backupCode?: string } | undefined>;

async function page(o: { twoStep?: boolean; keys?: 'held' | 'none' | 'aside'; answers?: Answer[] } = {}) {
  const s = server();
  const { first } = await set(s);
  if (o.keys === 'none') first.kept.clear();
  if (o.keys === 'aside') first.kept.set(user, { ...first.kept.get(user)!, aside: true });
  const answers = [...o.answers ?? [ok(undefined)]];
  const finish = vi.fn(async (_password: string, _newPassword: string, _code?: string): Promise<Answer> => (answers.length > 1 ? answers.shift()! : answers[0]!));
  const replace = vi.fn(async () => ({ recoveryKey: NEW_KEY, made: new Date('2026-12-25T00:00:00Z'), finish }));
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const api = fakeApi({ ...s.api, me: vi.fn(async () => ok({ ...me, twoStep: o.twoStep === true })), sessions: vi.fn(async () => ok([])), blocks: vi.fn(async () => ok([])),
    pushState: vi.fn(async () => fail('unknown', 404)) } as unknown as Parameters<typeof fakeApi>[0]);
  const go = vi.fn();
  const n: SettingsNav = { path: () => '/settings/encryption', push: () => undefined, replace: () => undefined, onPop: () => undefined };
  const encryption: Encryption = { store: first.store, load: () => Promise.resolve(flow), inApp: false, loadLink: () => Promise.reject(new Error('unused')), open: () => undefined, replace };
  mountSettings(root, api, go, undefined, undefined, n, undefined, false, undefined, encryption);
  await flush();
  await vi.waitFor(() => expect(root.textContent).toContain(say.keys.recoveryKey));
  return { root, go, finish, replace };
}
const q = <T extends Element = HTMLElement>(root: HTMLElement, selector: string) => root.querySelector<T>(selector)!;
const settle = () => new Promise((r) => setTimeout(r, 0));
async function type(root: HTMLElement, selector: string, value: string): Promise<void> {
  const input = q<HTMLInputElement>(root, selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
const submit = async (root: HTMLElement, selector: string) => { q(root, selector).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
const says = (root: HTMLElement, text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const shows = (root: HTMLElement, selector: string) => vi.waitFor(() => expect(root.querySelector(selector)).not.toBeNull());

async function ask(root: HTMLElement, password = 'old password', next = 'new password', code?: string): Promise<void> {
  if (root.querySelector('[data-replace]') === null) { q(root, '[data-lost-keys]').click(); await shows(root, '[data-replace]'); }
  await type(root, '#replace-password', password);
  await type(root, '#replace-new-password', next);
  if (code !== undefined) await type(root, '#replace-code', code);
  await submit(root, '[data-replace]');
}
async function saveTheKey(root: HTMLElement): Promise<void> {
  await shows(root, '[data-saved]');
  q(root, '[data-saved]').click();
  await shows(root, '#last-four');
  await type(root, '#last-four', 'ab12');
  await submit(root, '[data-confirm]');
}

afterEach(() => { document.body.replaceChildren(); });

describe('Settings: replacing the keys for a lost or stolen device', () => {
  it('E2E-64: offers it on a device with the keys, and says what it cannot do before anything is asked for', async () => {
    const { root, replace } = await page();
    expect(q(root, '[data-lost-keys]').textContent).toBe(say.keys.lostButton);
    q(root, '[data-lost-keys]').click();
    await shows(root, '[data-replace]');
    for (const words of [say.keys.lostTitle, say.keys.lostNote, say.keys.lostManager, say.keys.newPassword, say.keys.replace]) expect(root.textContent).toContain(words);
    expect(q<HTMLInputElement>(root, '#replace-password').type).toBe('password');
    expect(q<HTMLInputElement>(root, '#replace-new-password').autocomplete).toBe('new-password');
    // No code is asked for with two-step off.
    expect(root.querySelector('#replace-code')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it('E2E-64: a device without the keys offers nothing to replace', async () => {
    const { root } = await page({ keys: 'none' });
    expect(root.querySelector('[data-lost-keys]')).toBeNull();
  });

  it('E2E-64: a device whose keys were replaced elsewhere offers it too', async () => {
    const { root } = await page({ keys: 'aside' });
    await shows(root, '[data-lost-keys]');
  });

  it('E2E-65: nothing is sent until the new recovery key is saved and checked, then both passwords go', async () => {
    const { root, finish } = await page();
    await ask(root);
    await shows(root, '.recovery');
    expect([...root.querySelectorAll('.recovery span')].map((e) => e.textContent).join('-')).toBe(NEW_KEY);
    expect(finish).not.toHaveBeenCalled();
    await saveTheKey(root);
    await says(root, say.keys.replaced);
    expect(finish.mock.calls).toEqual([['old password', 'new password', undefined]]);
  });

  it('E2E-64: with two-step on it asks the code and sends it, and shows the new backup code where one was used', async () => {
    const { root, finish } = await page({ twoStep: true, answers: [ok({ backupCode: 'ABCD1234EFGH5678' })] });
    await ask(root, 'old password', 'new password', '123456');
    await saveTheKey(root);
    await says(root, say.keys.replaced);
    expect(finish.mock.calls).toEqual([['old password', 'new password', '123456']]);
    expect(q(root, '[data-backup-code]').textContent).toContain('ABCD 1234 EFGH 5678');
  });

  it('E2E-65: after a refusal the same saved key is sent with the next try, without showing it again', async () => {
    const { root, finish, replace } = await page({ answers: [no('wrong_password', 400), ok(undefined)] });
    await ask(root, 'mistyped');
    await saveTheKey(root);
    await says(root, say.errors.wrongPassword);
    expect(q<HTMLInputElement>(root, '#replace-password').value).toBe('');
    await ask(root);
    await says(root, say.keys.replaced);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(finish.mock.calls.map((c) => c[0])).toEqual(['mistyped', 'old password']);
  });

  it('E2E-67: keys added from another device meanwhile are said, and the next try sends again', async () => {
    const { root, finish } = await page({ answers: [no('keys_behind'), ok(undefined)] });
    await ask(root);
    await saveTheKey(root);
    await says(root, say.errors.keysBehind);
    await ask(root);
    await says(root, say.keys.replaced);
    expect(finish).toHaveBeenCalledTimes(2);
  });

  it('E2E-24: keys replaced elsewhere meanwhile say the saved key is not in use, until acknowledged', async () => {
    const { root } = await page({ answers: [no('keys_changed')] });
    await ask(root);
    await saveTheKey(root);
    await says(root, say.keys.unused);
    q(root, '[data-understood]').click();
    await vi.waitFor(() => expect(root.textContent).not.toContain(say.keys.unused));
  });

  it('E2E-65: with no answer the key stays on screen, to send again', async () => {
    const lost: Failure = { ok: false, status: 0, error: 'network' };
    const { root, finish } = await page({ answers: [lost, ok(undefined)] });
    await ask(root);
    await saveTheKey(root);
    await says(root, say.errors.network);
    expect(root.querySelector('#last-four')).not.toBeNull();
    await submit(root, '[data-confirm]');
    await says(root, say.keys.replaced);
    expect(finish).toHaveBeenCalledTimes(2);
  });

  it('E2E-65: a second press while it is being sent sends nothing more', async () => {
    let done!: (a: Answer) => void;
    const { root, finish } = await page();
    finish.mockImplementation(() => new Promise<Answer>((r) => { done = r; }));
    await ask(root);
    await saveTheKey(root);
    await submit(root, '[data-confirm]');
    expect(finish).toHaveBeenCalledTimes(1);
    done(ok(undefined));
    await says(root, say.keys.replaced);
  });

  it('E2E-18: a recovery key typed where a password belongs makes and sends nothing, and is said', async () => {
    const { root, replace } = await page();
    await ask(root, 'old password', NEW_KEY);
    await says(root, say.keys.notPassword);
    expect(replace).not.toHaveBeenCalled();
  });

  it('E2E-65: cancelling before the key is saved sends nothing', async () => {
    const { root, finish } = await page();
    await ask(root);
    await shows(root, '.recovery');
    q(root, '[data-replace-cancel]').click();
    await shows(root, '[data-lost-keys]');
    expect(finish).not.toHaveBeenCalled();
  });

  it('E2E-65: signed out meanwhile, it goes to sign in', async () => {
    const { root, go } = await page({ answers: [no('unauthorized', 401)] });
    await ask(root);
    await saveTheKey(root);
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/sign-in?next=%2Fsettings%2Fencryption'));
  });
});
