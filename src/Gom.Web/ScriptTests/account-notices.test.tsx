import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountNotice } from '../Scripts/api.js';
import { say } from '../Scripts/say.js';
import { formatTime } from '../Scripts/ui.js';
import { startChat } from './chat-harness.js';
import { fail, fill, flush, ok, text } from './helpers.js';

/** The cards at the top of the chat list about one's own account (ACC-25, ACC-26, ACC-28). */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); sessionStorage.clear(); });

const AT = '2026-12-10T07:05:00Z';
const signIn: AccountNotice = { id: 'n1', kind: 'sign_in', device: 'Chrome on Android', at: AT };
const changed: AccountNotice = { id: 'n2', kind: 'password_changed', device: '', at: AT };

const cards = () => [...root.querySelectorAll<HTMLElement>('[data-account-notice]')];
const tap = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); };
const submit = async () => { root.querySelector('[data-not-me-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); };

async function start(notices: AccountNotice[], api: Record<string, unknown> = {}) {
  const harness = startChat(root, { api: { accountNotices: vi.fn(async () => ok(notices)), dismissNotice: vi.fn(async () => ok(undefined)), notMe: vi.fn(async () => ok(undefined)), ...api } });
  await flush(); await flush();
  return harness;
}

describe('account notices', () => {
  it('ACC-25: a new sign-in shows the device and the time, with the two answers', async () => {
    await start([signIn]);

    expect(cards()).toHaveLength(1);
    expect(text(cards()[0]!)).toContain(`${say.accountNotices.sign_in('Chrome on Android')}, ${formatTime(AT)}`);
    expect(cards()[0]!.querySelector('[data-notice-ok]')!.textContent).toBe(say.accountNotices.itWasMe);
    expect(cards()[0]!.querySelector('[data-notice-not-me]')!.textContent).toBe(say.accountNotices.notMe);
  });

  it.each(['password_changed', 'password_reset', 'two_step_on', 'two_step_off', 'reset_link'] as const)('ACC-28: %s is said in words, with one OK', async (kind) => {
    await start([{ ...changed, kind }]);

    expect(text(cards()[0]!)).toContain(`${say.accountNotices[kind]}, ${formatTime(AT)}`);
    expect(cards()[0]!.querySelector('[data-notice-ok]')!.textContent).toBe('OK');
    expect(cards()[0]!.querySelector('[data-notice-not-me]')).toBeNull();
  });

  it.each(['encryption_device', 'keys_replaced', 'recovery_key_changed'] as const)('E2E-27: %s is said with the device and the time, and one OK', async (kind) => {
    await start([{ ...signIn, kind }]);

    expect(text(cards()[0]!)).toContain(`${say.accountNotices[kind]('Chrome on Android')}, ${formatTime(AT)}`);
    expect(cards()[0]!.querySelector('[data-notice-ok]')!.textContent).toBe('OK');
    expect(cards()[0]!.querySelector('[data-notice-not-me]')).toBeNull();
  });

  it('E2E-23: while the keys are put off, Chats keeps a bar that leads back to the question', async () => {
    const keysMissing = vi.fn();
    startChat(root, { keysMissing });
    await flush();

    expect(text(root.querySelector('[data-keys-bar]')!)).toContain(say.keys.missingBar);
    await tap('[data-keys-bar] button');
    expect(keysMissing).toHaveBeenCalled();
  });

  it('E2E-23: with the keys on the device there is no bar', async () => {
    await start([]);

    expect(root.querySelector('[data-keys-bar]')).toBeNull();
  });

  it('ACC-26: "It was me" tells the server and takes the card away', async () => {
    const h = await start([signIn]);

    await tap('[data-notice-ok]');

    expect(h.api.dismissNotice).toHaveBeenCalledWith('n1');
    expect(cards()).toHaveLength(0);
  });

  it('ACC-26: a card that could not be dismissed stays', async () => {
    await start([signIn], { dismissNotice: vi.fn(async () => fail('unknown', 500)) });

    await tap('[data-notice-ok]');

    expect(cards()).toHaveLength(1);
  });

  it('ACC-26: "Not me" asks the password and ends nothing by itself', async () => {
    const h = await start([signIn]);

    await tap('[data-notice-not-me]');

    expect(root.querySelector('[data-not-me-form] input[type="password"]')).not.toBeNull();
    expect(h.api.notMe).not.toHaveBeenCalled();
  });

  it('ACC-26: the right password ends the sign-in and leads to changing the password', async () => {
    const h = await start([signIn]);
    await tap('[data-notice-not-me]');
    fill(root, '[name="not-me-password"]', 'my password');

    await submit();

    expect(h.api.notMe).toHaveBeenCalledWith('n1', 'my password');
    expect(h.go).toHaveBeenCalledWith('/settings/account');
    expect(sessionStorage.getItem('gom.not-me')).toBe('1');
  });

  it('ACC-26: a wrong password is said, and the person stays', async () => {
    const h = await start([signIn], { notMe: vi.fn(async () => fail('wrong_password', 400)) });
    await tap('[data-notice-not-me]');
    fill(root, '[name="not-me-password"]', 'wrong');

    await submit();

    expect(text(cards()[0]!)).toContain(say.errors.wrongPassword);
    expect(h.go).not.toHaveBeenCalled();
  });

  it('ACC-25: looks again when told something changed', async () => {
    const notices: AccountNotice[] = [];
    const h = await start([], { accountNotices: vi.fn(async () => ok([...notices])) });
    notices.push(signIn);

    h.handlers().notices!();
    await flush();

    expect(cards()).toHaveLength(1);
  });
});
