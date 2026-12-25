/**
 * Passing a chat's earlier keys to a friend who set up later (docs/encryption.md §7): the friend's account publishes an encryption
 * key, the other member's device seals each content key to it (HPKE) and signs what it sealed, and the friend's device checks both.
 */
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import { ed25519 } from '@noble/curves/ed25519.js';
import { toBase64, type Bytes } from '../keys/crypto.js';
import { framed } from './envelope.js';
import type { Person, Pin } from './trust.js';

/** The encapsulated key in front of what is sealed. */
const ENCAPSULATED = 32;
// @hpke/dhkem-x25519's own X25519, never @hpke/core's class of the same name, which needs Web Crypto's (Chrome 133).
const suite = () => new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

/** The account's encryption key pair: from the account secret, so every device of the person has the same one. */
async function pair(accountSecret: Uint8Array) {
  const root = await crypto.subtle.importKey('raw', buffer(accountSecret), 'HKDF', false, ['deriveBits']);
  const seed = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: buffer(framed('gom/encryption-seed/v1')) }, root, 256);
  return suite().kem.deriveKeyPair(seed);
}

const vouched = (userId: string, publicKey: string) => framed('gom/encryption-key/v1', userId, publicKey);

/** What is published: the public key, and the account key's signature that it is this person's. */
export async function encryptionKey(accountSecret: Uint8Array, userId: string): Promise<{ publicKey: string; certificate: string }> {
  const publicKey = toBase64(new Uint8Array(await suite().kem.serializePublicKey((await pair(accountSecret)).publicKey)));
  return { publicKey, certificate: toBase64(ed25519.sign(vouched(userId, publicKey), accountSecret)) };
}

/**
 * The key to hand this person earlier keys under, or null when they are to get none: only one certified under their pinned account
 * key, and only while that is the first they have had (E2E-56), here or by the server's account.
 */
export function givable(person: Person, pin: Pin | undefined, fromBase64: (text: string) => Uint8Array): Uint8Array | null {
  if (pin === undefined || pin.waiting !== undefined || pin.earlier.length > 0 || person.retiredKeys.length > 0) return null;
  if (!person.encryptionKey || !person.encryptionCertificate) return null;
  try {
    return ed25519.verify(fromBase64(person.encryptionCertificate), vouched(person.id, person.encryptionKey), fromBase64(pin.key))
      ? fromBase64(person.encryptionKey) : null;
  } catch {
    return null;
  }
}

export interface Row { chat: string; to: string; number: number }
const bound = ({ chat, to, number }: Row) => buffer(framed('gom/handover/v1', chat, to, String(number)));
const signed = (row: Row, sealed: Uint8Array) => framed('gom/handover/v1', row.chat, row.to, String(row.number), toBase64(sealed));

export async function sealKey(recipient: Uint8Array, row: Row, key: Bytes, deviceSecret: Uint8Array): Promise<{ sealed: Bytes; signature: Bytes }> {
  const hpke = suite();
  const context = await hpke.createSenderContext({ recipientPublicKey: await hpke.kem.deserializePublicKey(buffer(recipient)), info: bound(row) });
  const sealed = new Uint8Array([...new Uint8Array(context.enc), ...new Uint8Array(await context.seal(buffer(key)))]);
  return { sealed, signature: ed25519.sign(signed(row, sealed), deviceSecret) as Bytes };
}

/** Null when it is not what that device signed, or was not sealed to this account for this chat and number. */
export async function openKey(accountSecret: Uint8Array, row: Row, sealed: Uint8Array, signature: Uint8Array, device: Uint8Array): Promise<Bytes | null> {
  try {
    if (!ed25519.verify(signature, signed(row, sealed), device)) return null;
    const context = await suite().createRecipientContext({ recipientKey: (await pair(accountSecret)).privateKey, enc: buffer(sealed.subarray(0, ENCAPSULATED)), info: bound(row) });
    return new Uint8Array(await context.open(buffer(sealed.subarray(ENCAPSULATED)))) as Bytes;
  } catch {
    return null;
  }
}
