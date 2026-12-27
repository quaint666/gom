/** The web reading what the Android app's MLS library made (tests/vectors/phone-keys.json). The other way round is web.rs. */
import { readFileSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as mls from '../Scripts/e2e/mls.js';
import { direct, group, listOf, type Rules } from '../Scripts/e2e/rules.js';
import { vouchedBy, type Leaf } from '../Scripts/e2e/trust.js';
import { certify, fromBase64, toBase64, type Bytes } from '../Scripts/keys/crypto.js';

interface Made { welcome: string; welcomeKey: string; join: string; joinKey: string; remove: string; removeKey: string; groupInfo: string }
const phone = JSON.parse(readFileSync('../../tests/vectors/phone-keys.json', 'utf8')) as {
  made: number; chat: string; webPackage: { published: string; secret: string }; phonePackage: string; direct: Made; group: Made;
};
const AN = '11111111-1111-4111-8111-111111111111', BINH = '22222222-2222-4222-8222-222222222222';
const secret = (seed: number) => new Uint8Array(32).fill(seed) as Bytes;
const publicOf = (seed: number) => toBase64(ed25519.getPublicKey(secret(seed)));
const account = new Map([[AN, publicOf(1)], [BINH, publicOf(2)]]);
const mine: mls.Package = { published: fromBase64(phone.webPackage.published), secret: fromBase64(phone.webPackage.secret) };
const inTheChat = (leaf: Leaf) => vouchedBy(leaf, [account.get(leaf.userId) ?? '']);
const rules: Record<'direct' | 'group', Rules> = { direct, group: group({ keys: (id) => (account.has(id) ? [account.get(id)!] : null), earlier: () => [] }) };
const self = (userId: string, deviceId: string, seed: number, under: number): mls.Self => {
  const devicePublic = ed25519.getPublicKey(secret(seed)) as Bytes;
  return { userId, deviceId, deviceSecret: secret(seed), devicePublic, certificate: certify(secret(under), userId, deviceId, devicePublic) };
};
const devices = (state: Parameters<typeof mls.members>[0]) => mls.members(state).map((m) => m.deviceId).sort();
const key = async (state: Parameters<typeof mls.contentKey>[0]) => toBase64(await mls.contentKey(state, phone.chat));

// The packages run out 82 days after they were made: the clock stands at that day.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: phone.made }); });
afterEach(() => { vi.useRealTimers(); });

describe.each(['direct', 'group'] as const)('keys the phone made for a chat (%s)', (kind) => {
  const made = phone[kind];
  const welcomed = () => mls.welcomed(phone.chat, fromBase64(made.welcome), mine, inTheChat, rules[kind]);

  it('E2E-50: the phone’s welcome gives this browser the phone’s key', async () => {
    const state = await welcomed();
    expect(await key(state)).toBe(made.welcomeKey);
    expect(mls.keyNumber(state)).toBe(2);
    expect(devices(state)).toEqual(['an-phone', 'binh-web']);
  });

  it('E2E-44, E2E-46: a phone coming in by itself, and one taken out, are followed to the same keys', async () => {
    const joined = await mls.apply(await welcomed(), fromBase64(made.join), inTheChat, rules[kind]);
    expect(await key(joined)).toBe(made.joinKey);
    expect(devices(joined)).toEqual(['an-phone', 'binh-phone', 'binh-web']);
    const after = await mls.apply(joined, fromBase64(made.remove), inTheChat, rules[kind]);
    expect(await key(after)).toBe(made.removeKey);
    expect(devices(after)).toEqual(['an-phone', 'binh-web']);
  });

  it('E2E-44: a phone certified under a key that is not its person’s is not let in', async () => {
    const forged = (leaf: Leaf) => leaf.deviceId !== 'binh-phone' && inTheChat(leaf);
    await expect(mls.apply(await welcomed(), fromBase64(made.join), forged, rules[kind])).rejects.toThrow();
  });

  it('E2E-89: this browser comes in by the phone’s group information, and by its own old place', async () => {
    const info = fromBase64(made.groupInfo);
    const fresh = await mls.join(self(BINH, 'binh-new', 23, 2), phone.chat, info, inTheChat, rules[kind]);
    expect([fresh.resync, devices(fresh.state)]).toEqual([false, ['an-phone', 'binh-new', 'binh-web']]);
    const again = await mls.join(self(BINH, 'binh-web', 21, 2), phone.chat, info, inTheChat, rules[kind]);
    expect([again.resync, devices(again.state)]).toEqual([true, ['an-phone', 'binh-web']]);
  });

  it('E2E-50: the phone’s own package is added by this browser', async () => {
    const published = fromBase64(phone.phonePackage);
    expect(mls.fitsGroups(published)).toBe(true);
    expect(mls.packageLeaf(published)).toMatchObject({ userId: AN, deviceId: 'an-tablet' });
    const next = await mls.step(await welcomed(), [], [published], inTheChat);
    expect(devices(next.state)).toEqual(['an-phone', 'an-tablet', 'binh-web']);
  });
});

describe('a group the phone made', () => {
  it('E2E-81: names the people its keys are for, as the web reads the list', async () => {
    const list = listOf(mls.infoExtensions(phone.chat, fromBase64(phone.group.groupInfo)));
    expect(list).toEqual({ base: 0, people: new Map([[AN, { key: account.get(AN), first: 1 }], [BINH, { key: account.get(BINH), first: 1 }]]) });
    expect(mls.infoExtensions(phone.chat, fromBase64(phone.direct.groupInfo))).toEqual([]);
  });
});
