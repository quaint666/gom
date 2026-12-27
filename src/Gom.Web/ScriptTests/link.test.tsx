import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../Scripts/api.js';
import * as flow from '../Scripts/keys/flow.js';
import { fromBase64, toBase64 } from '../Scripts/keys/crypto.js';
import { gateChats } from '../Scripts/keys-gate.js';
import * as link from '../Scripts/link/index.js';
import { linkCode, parseLinkCode } from '../Scripts/link/code.js';
import { sealKeys } from '../Scripts/link/seal.js';
import { say } from '../Scripts/say.js';
import { LINK_POLL_MS } from '../Scripts/view/linkshow.js';
import { browser, no, ok, server, set, user } from './keys-fake.js';
import type { Kept } from '../Scripts/keys/store.js';

const REQUEST = '11111111-2222-4333-8444-555555555555';
const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, standing: 'member' as const };

/** A person set up on one browser, and a second one showing its code; `answer` is what the first device would send. */
async function setup() {
  const s = server();
  const { first } = await set(s);
  const second = browser();
  let sealed: string | null = null;
  let gone = false;
  const takeLink = vi.fn(async () => {
    if (gone) return no('link_gone', 404);
    const found = sealed;
    sealed = null;
    return ok({ sealed: found });
  });
  const openLink = vi.fn(async () => ok({ id: REQUEST, seconds: 120 }));
  const api = { ...s.api, openLink, takeLink, me: vi.fn(async () => ok(me)) } as unknown as Api;
  const root = document.createElement('div');
  document.body.append(root);
  const mount = vi.fn();
  gateChats(root, { store: second.store, load: () => Promise.resolve(flow), replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.resolve(link), inApp: false, open: () => undefined }, api, vi.fn(), mount);
  const identity = first.kept.get(user)!.identity;
  const code = () => root.querySelector('.qrcode')!.getAttribute('data-code')!;
  return {
    s, root, mount, api, second, identity, code, openLink, takeLink,
    async show() {
      await vi.waitFor(() => expect(root.querySelector('[data-from-device]')).not.toBeNull());
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      root.querySelector<HTMLElement>('[data-from-device]')!.click();
      await vi.waitFor(() => expect(root.querySelector('.qrcode')).not.toBeNull());
    },
    /** What the device with the keys sends after scanning what is on screen. */
    async answer(keys = identity, to = user, request = REQUEST) {
      sealed = toBase64(await sealKeys(parseLinkCode(code())!.publicKey, to, request, keys));
    },
    gone() { gone = true; },
    async poll() { await vi.advanceTimersByTimeAsync(LINK_POLL_MS); },
  };
}

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); localStorage.clear(); });

describe('getting the keys from another device', () => {
  it('E2E-28: the code is shown, and once the other device answers, the keys are here and the chats open', async () => {
    const t = await setup();
    await t.show();
    await t.poll();
    expect(t.mount).not.toHaveBeenCalled();
    await t.answer();
    await t.poll();
    await vi.waitFor(() => expect(t.mount).toHaveBeenCalled());
    const kept = t.second.kept.get(user)!.identity;
    expect(kept.accountSecret).toEqual(t.identity.accountSecret);
    expect(kept.backupKey).toEqual(t.identity.backupKey);
    expect(kept.deviceId).not.toBe(t.identity.deviceId);
    expect(t.s.devices.size).toBe(2);
  });

  it('E2E-20: the code is no web address, and holds the request and a public key', async () => {
    const t = await setup();
    await t.show();
    expect(parseLinkCode(t.code())!.id).toBe(REQUEST);
    expect(parseLinkCode(t.code())!.publicKey).toHaveLength(32);
    expect(() => new URL(t.code())).toThrow();
  });

  it('E2E-22: the public key in the code is never sent to the server', async () => {
    const t = await setup();
    await t.show();
    // Read while it is on screen: the chats take its place once the keys are here.
    const key = parseLinkCode(t.code())!.publicKey;
    await t.answer();
    await t.poll();
    await vi.waitFor(() => expect(t.mount).toHaveBeenCalled());
    const everything = JSON.stringify([t.s.sent, t.openLink.mock.calls, t.takeLink.mock.calls]);
    for (const form of [toBase64(key), toBase64(key).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''), JSON.stringify([...key]).slice(1, -1)]) expect(everything).not.toContain(form);
    expect(everything).not.toContain('GOM LINK');
  });

  it.each([
    ['keys that are not this account\'s', async (t: Awaited<ReturnType<typeof setup>>) => t.answer({ ...t.identity, accountSecret: fromBase64(btoa('x'.repeat(32))) })],
    ['a backup key that opens nothing of theirs', async (t: Awaited<ReturnType<typeof setup>>) => t.answer({ ...t.identity, backupKey: fromBase64(btoa('y'.repeat(32))) })],
    ['keys sealed for another person', async (t: Awaited<ReturnType<typeof setup>>) => t.answer(t.identity, 'someone-else')],
    ['keys sealed for another request', async (t: Awaited<ReturnType<typeof setup>>) => t.answer(t.identity, user, 'another')],
  ])('E2E-22: %s are refused, and nothing is kept', async (_, send) => {
    const t = await setup();
    await t.show();
    await send(t);
    await t.poll();
    await vi.waitFor(() => expect(t.root.textContent).toContain(say.link.mismatch));
    expect(t.second.kept.size).toBe(0);
    expect(t.mount).not.toHaveBeenCalled();
  });

  it.each([
    ['the server says it is gone', async (t: Awaited<ReturnType<typeof setup>>) => { t.gone(); await t.poll(); }],
    ['its 2 minutes pass', async () => { await vi.advanceTimersByTimeAsync(120_000); }],
  ])('E2E-28: a code that has run out, as %s, is said, with a way to make a new one', async (_, run) => {
    const t = await setup();
    await t.show();
    await run(t);
    await vi.waitFor(() => expect(t.root.textContent).toContain(say.link.expired));
    expect(t.root.querySelector('.qrcode')).toBeNull();
    const asked = t.takeLink.mock.calls.length;
    await t.poll();
    expect(t.takeLink.mock.calls.length).toBe(asked);
    t.root.querySelector<HTMLElement>('[data-new-code]')!.click();
    await vi.waitFor(() => expect(t.openLink).toHaveBeenCalledTimes(2));
  });

  it('E2E-28: going back stops the asking', async () => {
    const t = await setup();
    await t.show();
    t.root.querySelector<HTMLElement>('[data-show-back]')!.click();
    await vi.waitFor(() => expect(t.root.querySelector('#recovery-key')).not.toBeNull());
    await t.poll();
    expect(t.takeLink).not.toHaveBeenCalled();
  });
});

describe('giving the keys to another device', () => {
  /** A device with the person's keys, the flag given on what it keeps, asked for them by a code. */
  async function scanned(flag: (kept: Kept) => Partial<Kept>) {
    const s = server();
    const { first } = await set(s);
    const kept = first.kept.get(user)!;
    await first.store.save({ ...kept, ...flag(kept) });
    const answerLink = vi.fn(async (): ReturnType<Api['answerLink']> => ok(undefined));
    const api = { keys: s.api.keys, linkDevice: vi.fn(async () => ok({ device: 'Phone' })), answerLink };
    const offer = await link.offerKeys({ api, store: first.store }, user, linkCode(REQUEST, new Uint8Array(32).fill(9)));
    if (offer === null || offer === 'gone' || 'ok' in offer) throw new Error('no offer');
    return { offer, answerLink, api, s, first, deviceId: kept.identity.deviceId };
  }

  it('E2E-21: a device that has the keys sends them when asked to', async () => {
    const { offer, answerLink } = await scanned(() => ({}));
    expect(answerLink).not.toHaveBeenCalled();
    expect(await offer.send()).toBe('sent');
    expect(answerLink).toHaveBeenCalledTimes(1);
  });

  it('E2E-25: keys that were set aside are not given to another device', async () => {
    const { offer, answerLink } = await scanned(() => ({ aside: true }));
    expect(await offer.send()).toBe('no_keys');
    expect(answerLink).not.toHaveBeenCalled();
  });

  // no requirement: which keys may be handed over before the server has them
  it('keys the server has not confirmed are not given to another device', async () => {
    const { offer, answerLink } = await scanned((kept) => ({
      pending: { accountKey: toBase64(kept.identity.accountPublic) } as NonNullable<Kept['pending']>,
    }));
    expect(await offer.send()).toBe('no_keys');
    expect(answerLink).not.toHaveBeenCalled();
  });

  // no requirement: E2E-15 says it wipes them, not what its open page sends meanwhile
  it('a device the server has removed gives its keys to nobody', async () => {
    const { offer, answerLink, s, deviceId } = await scanned(() => ({}));
    s.devices.set(deviceId, { bound: true, removed: true });
    expect(await offer.send()).toBe('no_keys');
    expect(answerLink).not.toHaveBeenCalled();
  });

  // no requirement: an edge of the order things happen in
  it('keys wiped since the code was scanned are not sent', async () => {
    const { offer, answerLink, first } = await scanned(() => ({}));
    await first.store.wipe(user);
    expect(await offer.send()).toBe('no_keys');
    expect(answerLink).not.toHaveBeenCalled();
  });

  // no requirement: what a missing answer does
  it('with no answer about the person’s keys nothing is sent', async () => {
    const { offer, answerLink, s } = await scanned(() => ({}));
    s.goDown(true);
    expect(await offer.send()).toMatchObject({ ok: false, error: 'network' });
    expect(answerLink).not.toHaveBeenCalled();
  });

  // no requirement: which answer the page is told
  it('a server that says it holds no keys of theirs is told as having none', async () => {
    const { offer, answerLink } = await scanned(() => ({}));
    answerLink.mockResolvedValue(no('no_keys'));
    expect(await offer.send()).toBe('no_keys');
  });
});
