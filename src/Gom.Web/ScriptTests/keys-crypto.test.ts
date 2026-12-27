import { describe, expect, it } from 'vitest';
import { certified, certify, fits, newIdentity, open, seal } from '../Scripts/keys/crypto.js';

const bytes = (length: number, fill: number) => new Uint8Array(length).fill(fill);
const text = (s: string) => new TextEncoder().encode(s);
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const recovery = bytes(40, 9);
const user = '0190c0de-0000-7000-8000-000000000001';
const backupKey = bytes(32, 1);
const accountSecret = bytes(32, 2);

/** The stored format, made here with the browser's own crypto and nothing of Gom's (the plan, "Shared formats"). */
async function byHand(): Promise<{ wrappedKey: Uint8Array<ArrayBuffer>; data: Uint8Array<ArrayBuffer> }> {
  const root = await crypto.subtle.importKey('raw', recovery, 'HKDF', false, ['deriveKey']);
  const wrapper = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text('gom/recovery/v1') }, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const sealed = async (key: CryptoKey, plain: Uint8Array<ArrayBuffer>, nonce: Uint8Array<ArrayBuffer>) =>
    Uint8Array.from([...nonce, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: text(user) }, key, plain))]);
  const backup = await crypto.subtle.importKey('raw', backupKey, 'AES-GCM', false, ['encrypt']);
  return {
    wrappedKey: await sealed(wrapper, backupKey, bytes(12, 3)),
    data: await sealed(backup, text(JSON.stringify({ v: 1, accountKey: base64(accountSecret), contentKeys: [] })), bytes(12, 4)),
  };
}

describe('the sealed backup', () => {
  it('E2E-14: is opened by the recovery key, giving back the same two keys', async () => {
    const sealed = await seal(recovery, user, backupKey, accountSecret);
    expect(await open(recovery, user, sealed)).toEqual({ backupKey, accountSecret });
    expect(sealed.wrappedKey.length).toBe(60);
  });

  it('E2E-14: reads the stored format as written down, so it cannot change unnoticed', async () => {
    expect(await open(recovery, user, await byHand())).toEqual({ backupKey, accountSecret });
  });

  // no requirement: a later format is for a later Gom to read, not for this one to guess at
  it('is not opened when it says it is of another format', async () => {
    const backup = await crypto.subtle.importKey('raw', backupKey, 'AES-GCM', false, ['encrypt']);
    const { wrappedKey } = await seal(recovery, user, backupKey, accountSecret);
    const saying = async (v: unknown) => {
      const plain = text(JSON.stringify({ v, accountKey: base64(accountSecret), contentKeys: [] }));
      const data = Uint8Array.from([...bytes(12, 4), ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bytes(12, 4), additionalData: text(user) }, backup, plain))]);
      return open(recovery, user, { wrappedKey, data });
    };
    expect(await saying(1)).not.toBeNull();
    for (const other of [2, 0, '1', undefined]) expect(await saying(other)).toBeNull();
  });

  it('E2E-22: a backup key fits only what was sealed under it, for its own person, unaltered', async () => {
    const { data } = await seal(recovery, user, backupKey, accountSecret);
    expect(await fits(backupKey, user, data)).toBe(true);
    expect(await fits(bytes(32, 8), user, data)).toBe(false);
    expect(await fits(backupKey, 'someone else', data)).toBe(false);
    expect(await fits(backupKey, user, data.slice(0, -1))).toBe(false);
    expect(await fits(backupKey, user, new Uint8Array(0))).toBe(false);
  });

  it('E2E-14: is not opened by another key, for another person, or once a byte has changed', async () => {
    const sealed = await seal(recovery, user, backupKey, accountSecret);
    const flipped = (b: Uint8Array<ArrayBuffer>) => { const copy = b.slice(); copy[copy.length - 1]! ^= 1; return copy; };
    expect(await open(bytes(40, 8), user, sealed)).toBeNull();
    expect(await open(recovery, user.replace(/1$/, '2'), sealed)).toBeNull();
    expect(await open(recovery, user, { ...sealed, wrappedKey: flipped(sealed.wrappedKey) })).toBeNull();
    expect(await open(recovery, user, { ...sealed, data: flipped(sealed.data) })).toBeNull();
    expect(await open(recovery, user, { ...sealed, data: new Uint8Array(3) })).toBeNull();
  });
});

describe('a device\'s certificate', () => {
  // no requirement: the certificate is checked by other devices from phase 4 on
  it('is the account key\'s Ed25519 signature over the person, the device and its key', async () => {
    const me = newIdentity();
    const certificate = certify(me.accountSecret, user, me.deviceId, me.devicePublic);
    const key = await crypto.subtle.importKey('raw', me.accountPublic, 'Ed25519', false, ['verify']);
    expect(await crypto.subtle.verify('Ed25519', key, certificate, text(`gom/device/v1\n${user}\n${me.deviceId}\n${base64(me.devicePublic)}`))).toBe(true);
    expect(certified(me.accountPublic, user, me.deviceId, me.devicePublic, certificate)).toBe(true);
  });

  // no requirement: as above
  it('does not hold for another account, person, device or key', () => {
    const me = newIdentity();
    const other = newIdentity();
    const certificate = certify(me.accountSecret, user, me.deviceId, me.devicePublic);
    expect(certified(other.accountPublic, user, me.deviceId, me.devicePublic, certificate)).toBe(false);
    expect(certified(me.accountPublic, 'someone', me.deviceId, me.devicePublic, certificate)).toBe(false);
    expect(certified(me.accountPublic, user, other.deviceId, me.devicePublic, certificate)).toBe(false);
    expect(certified(me.accountPublic, user, me.deviceId, other.devicePublic, certificate)).toBe(false);
  });

  // no requirement: every person and device gets keys of its own
  it('is made from keys that are new each time', () => {
    const [a, b] = [newIdentity(), newIdentity()];
    for (const part of ['accountSecret', 'deviceSecret', 'backupKey', 'deviceId'] as const) expect(a[part]).not.toEqual(b[part]);
    expect(a.accountSecret).not.toEqual(a.deviceSecret);
  });
});
