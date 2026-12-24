/**
 * The keys on their way from one device to another: HPKE (RFC 9180) to the public key in the code, bound to the person and the
 * request. X25519 is @hpke/dhkem-x25519's own, never @hpke/core's class of the same name, which needs Web Crypto's X25519 (Chrome
 * 133; Gom supports 123).
 */
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import type { Bytes } from '../keys/crypto.js';

export interface Opened { accountSecret: Bytes; backupKey: Bytes }

const KEY = 32;
const suite = () => new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const info = (userId: string, requestId: string): ArrayBuffer => new TextEncoder().encode(`gom/link/v1\n${userId}\n${requestId}`).buffer as ArrayBuffer;
const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

/** A one-time pair for one request; the private half never leaves this page's memory. */
export async function newLinkKeys(): Promise<{ publicKey: Bytes; open(userId: string, requestId: string, sealed: Uint8Array): Promise<Opened | null> }> {
  const hpke = suite();
  const pair = await hpke.kem.generateKeyPair();
  return {
    publicKey: new Uint8Array(await hpke.kem.serializePublicKey(pair.publicKey)),
    /** Null when it was not sealed to this key for this person and request, or was altered. */
    async open(userId, requestId, sealed) {
      try {
        const context = await hpke.createRecipientContext({ recipientKey: pair.privateKey, enc: buffer(sealed.subarray(0, KEY)), info: info(userId, requestId) });
        const plain = new Uint8Array(await context.open(buffer(sealed.subarray(KEY))));
        return plain.length === 2 * KEY ? { accountSecret: plain.slice(0, KEY), backupKey: plain.slice(KEY) } : null;
      } catch {
        return null;
      }
    },
  };
}

/** The encapsulated key, then the sealed account and backup keys. */
export async function sealKeys(publicKey: Uint8Array, userId: string, requestId: string, keys: Opened): Promise<Bytes> {
  const hpke = suite();
  const context = await hpke.createSenderContext({ recipientPublicKey: await hpke.kem.deserializePublicKey(buffer(publicKey)), info: info(userId, requestId) });
  const plain = new Uint8Array(2 * KEY);
  plain.set(keys.accountSecret);
  plain.set(keys.backupKey, KEY);
  const sealed = new Uint8Array(await context.seal(buffer(plain)));
  const whole = new Uint8Array(context.enc.byteLength + sealed.length);
  whole.set(new Uint8Array(context.enc));
  whole.set(sealed, context.enc.byteLength);
  return whole;
}
