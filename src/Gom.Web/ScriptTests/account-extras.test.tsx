/** Signing out every other device, and what a device signed out that way does (ACC-30, ACC-31). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../Scripts/api.js';
import type { Encryption } from '../Scripts/keys-gate.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, fill, flush, ok, text } from './helpers.js';

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };
const here = { id: 's1', deviceLabel: 'Chrome on Android', current: true, createdAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z' };
const there = { ...here, id: 's2', deviceLabel: 'Firefox on Linux', current: false };

async function page(over: Parameters<typeof fakeApi>[0] = {}, encrypted = false, deviceId: string | null = null) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const api = fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([here, there])), blocks: vi.fn(async () => ok([])),
    pushState: vi.fn(async () => fail('unknown', 404)), ...over });
  const n: SettingsNav = { path: () => '/settings/account', push: () => undefined, replace: () => undefined, onPop: () => undefined };
  const encryption = { store: { load: async () => deviceId === null ? null : { userId: me.id, identity: { deviceId } } }, inApp: false } as unknown as Encryption;
  mountSettings(root, api, vi.fn(), undefined, undefined, n, undefined, false, undefined, encrypted ? encryption : undefined);
  await flush();
  return root;
}
const q = <T extends Element = HTMLElement>(root: HTMLElement, selector: string) => root.querySelector<T>(selector)!;
async function endThem(root: HTMLElement, password = 'my password'): Promise<void> {
  q(root, '[data-sign-out-others]').click();
  await flush();
  fill(q(root, '[data-end-others]'), 'input[name="end-others-password"]', password);
  q(root, '[data-end-others]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
}
afterEach(() => { document.body.replaceChildren(); });

describe('Settings: sign out all other devices', () => {
  it('ACC-30: asks for the password once, ends them, and offers to change the password', async () => {
    const endOtherSessions = vi.fn(async () => ok({ ended: 1 }));
    const sessions = vi.fn(async () => ok([here, there]));
    const root = await page({ endOtherSessions, sessions });
    sessions.mockImplementation(async () => ok([here]));
    await endThem(root);

    expect(endOtherSessions).toHaveBeenCalledWith('my password', undefined);
    expect(text(q(root, '[data-others-ended]'))).toContain(say.settings.othersEnded(1));
    expect(root.querySelector('[data-session="s2"]')).toBeNull();
    // With encryption off there are no keys to speak of.
    expect(root.querySelector('[data-lost-device]')).toBeNull();
    q(root, '[data-change-password]').click();
    expect(document.activeElement).toBe(q(root, '[data-password] input[name="current"]'));
  });

  it('ACC-30: says a lost device needs the keys replaced too, where encryption is on', async () => {
    const root = await page({ endOtherSessions: vi.fn(async () => ok({ ended: 2 })) }, true);
    await endThem(root);
    expect(text(q(root, '[data-lost-device]'))).toBe(say.settings.lostDevice);
  });

  it('ACC-30: offers to replace the keys there, and the way leads to them', async () => {
    const root = await page({ endOtherSessions: vi.fn(async () => ok({ ended: 2 })) }, true);
    await endThem(root);
    const offer = q<HTMLAnchorElement>(root, '[data-replace-keys]');
    expect([offer.textContent, offer.getAttribute('href')]).toEqual([say.keys.lostButton, '/settings/encryption']);
  });

  it('ACC-30: names this device, so the server leaves it', async () => {
    const endOtherSessions = vi.fn(async () => ok({ ended: 1 }));
    const root = await page({ endOtherSessions }, true, 'device-1');
    await endThem(root);
    expect(endOtherSessions).toHaveBeenCalledWith('my password', 'device-1');
  });

  it('ACC-30: says a wrong password and ends nothing, and a second tap sends nothing more', async () => {
    let answer: (r: ReturnType<typeof fail>) => void = () => undefined;
    const endOtherSessions = vi.fn(() => new Promise<ReturnType<typeof fail>>((r) => { answer = r; }));
    const root = await page({ endOtherSessions });
    await endThem(root);
    q(root, '[data-end-others]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(endOtherSessions).toHaveBeenCalledTimes(1);
    answer(fail('wrong_password'));
    await flush();
    expect(text(q(root, '[data-end-others] [role="alert"]'))).toContain(say.errors.wrongPassword);
    expect(root.querySelector('[data-others-ended]')).toBeNull();
  });

  it('ACC-30: is not offered with no other device', async () => {
    const root = await page({ sessions: vi.fn(async () => ok([here])) });
    expect(root.querySelector('[data-sign-out-others]')).toBeNull();
  });
});

describe('a device signed out by its person', () => {
  const answer = (error: string, extra: object = {}) => vi.fn(async () => new Response(JSON.stringify({ error, ...extra }), { status: 401, headers: { 'Content-Type': 'application/json' } }));

  it('ACC-31: wipes before the page hears "unauthorized"', async () => {
    const order: string[] = [];
    const api = createApi(answer('ended_by_you', { user: 'u1' }), undefined, {
      onEndedByYou: async (user) => { await Promise.resolve(); order.push(`wiped ${user}`); },
    });
    const result = await api.me();
    order.push(result.ok ? 'ok' : result.error);
    expect(order).toEqual(['wiped u1', 'unauthorized']);
  });

  it('ACC-31: keeps everything when the session ended any other way', async () => {
    const onEndedByYou = vi.fn();
    const api = createApi(vi.fn(async () => new Response(null, { status: 401 })), undefined, { onEndedByYou });
    const result = await api.me();
    expect(result.ok ? 'ok' : result.error).toBe('unauthorized');
    expect(onEndedByYou).not.toHaveBeenCalled();
  });
});
