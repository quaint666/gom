/**
 * The keys' own arithmetic (docs/encryption.md §3; formats in docs/superpowers/plans/2026-12-23-encryption-keys.md). Signing is
 * Ed25519 from @noble/curves, because Web Crypto has it only from Chrome 137 and Gom supports 123; the rest is Web Crypto.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { randomBytes, type RandomBytes } from './recovery.js';

export type Bytes = Uint8Array<ArrayBuffer>;
export interface Identity {
  accountSecret: Bytes;
  accountPublic: Bytes;
  deviceId: string;
  deviceSecret: Bytes;
  devicePublic: Bytes;
  backupKey: Bytes;
}
export interface Sealed { wrappedKey: Bytes; data: Bytes }

const NONCE = 12;
const text = (value: string): Bytes => new TextEncoder().encode(value) as Bytes;
export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
export const fromBase64 = (value: string): Bytes => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

export function newIdentity(random: RandomBytes = randomBytes): Identity {
  const accountSecret = random(32) as Bytes;
  const deviceSecret = random(32) as Bytes;
  return {
    accountSecret, accountPublic: ed25519.getPublicKey(accountSecret) as Bytes,
    deviceId: crypto.randomUUID(), deviceSecret, devicePublic: ed25519.getPublicKey(deviceSecret) as Bytes,
    backupKey: random(32) as Bytes,
  };
}

const vouched = (userId: string, deviceId: string, devicePublic: Uint8Array): Bytes => text(`gom/device/v1\n${userId}\n${deviceId}\n${toBase64(devicePublic)}`);

export const certify = (accountSecret: Uint8Array, userId: string, deviceId: string, devicePublic: Uint8Array): Bytes =>
  ed25519.sign(vouched(userId, deviceId, devicePublic), accountSecret) as Bytes;

export const certified = (accountPublic: Uint8Array, userId: string, deviceId: string, devicePublic: Uint8Array, certificate: Uint8Array): boolean =>
  ed25519.verify(certificate, vouched(userId, deviceId, devicePublic), accountPublic);

async function recoveryKey(recovery: Uint8Array): Promise<CryptoKey> {
  const root = await crypto.subtle.importKey('raw', recovery as Bytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text('gom/recovery/v1') }, root,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const aes = (key: Bytes): Promise<CryptoKey> => crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** nonce || ciphertext and tag, bound to the person it belongs to. */
async function lock(key: CryptoKey, userId: string, plain: Bytes): Promise<Bytes> {
  const nonce = randomBytes(NONCE) as Bytes;
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: text(userId) }, key, plain));
  const whole = new Uint8Array(NONCE + sealed.length);
  whole.set(nonce);
  whole.set(sealed, NONCE);
  return whole;
}

const unlock = async (key: CryptoKey, userId: string, whole: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: whole.slice(0, NONCE), additionalData: text(userId) }, key, whole.slice(NONCE)));

export async function seal(recovery: Uint8Array, userId: string, backupKey: Bytes, accountSecret: Uint8Array): Promise<Sealed> {
  return {
    wrappedKey: await lock(await recoveryKey(recovery), userId, backupKey),
    data: await lock(await aes(backupKey), userId, text(JSON.stringify({ v: 1, accountKey: toBase64(accountSecret), contentKeys: [] }))),
  };
}

/** Null when the recovery key is not the one, the backup is another person's, or it has been altered. */
export async function open(recovery: Uint8Array, userId: string, sealed: Sealed): Promise<{ backupKey: Bytes; accountSecret: Bytes } | null> {
  try {
    const backupKey = await unlock(await recoveryKey(recovery), userId, sealed.wrappedKey);
    const data = JSON.parse(new TextDecoder().decode(await unlock(await aes(backupKey), userId, sealed.data))) as { v: number; accountKey: string };
    if (data.v !== 1) return null;
    return { backupKey, accountSecret: fromBase64(data.accountKey) };
  } catch {
    return null;
  }
}

/** The public half of a private key, to hold a server's account key against the one in the backup. */
export const publicOf = (secret: Uint8Array): Bytes => ed25519.getPublicKey(secret) as Bytes;

/** Whether this backup key is the one these data were sealed with. */
export async function fits(backupKey: Bytes, userId: string, data: Bytes): Promise<boolean> {
  try { await unlock(await aes(backupKey), userId, data); return true; } catch { return false; }
}
