/**
 * One encrypted message (docs/encryption.md §3): its words sealed with a key made for it alone from the chat's content key, and
 * signed, with everything that travels beside it, by the sending device. A message key opens its one message and no other, so a
 * reported message can be shown to the owner without opening the rest.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import type { Bytes } from '../keys/crypto.js';

/** What travels readably beside the sealed words; all of it is signed. `replyTo` is '' for a message that answers none. */
export interface Header { chat: string; sender: string; clientId: string; replyTo: string; keyNumber: number; revision: number }
/** `box`: the sealed list of the message's files (box.ts). */
export type Content = { text: string; box?: string } | { sticker: string };
export interface Envelope { ciphertext: Bytes; signature: Bytes }

const NONCE = 12;
/** The server's own longest message, in UTF-16 units. */
const MAX_TEXT = 16_000;
const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

/** Each part behind its length, so no two lists of parts make the same bytes. */
export function framed(...parts: (string | Uint8Array)[]): Bytes {
  const all = parts.map((p) => (typeof p === 'string' ? utf8(p) : p));
  const whole = new Uint8Array(all.reduce((n, p) => n + 4 + p.length, 0));
  const view = new DataView(whole.buffer);
  let at = 0;
  for (const part of all) {
    view.setUint32(at, part.length);
    whole.set(part, at + 4);
    at += 4 + part.length;
  }
  return whole;
}

export const bound = (h: Header): Bytes => framed(h.chat, h.sender, h.clientId, h.replyTo, String(h.keyNumber), String(h.revision));
const signed = (h: Header, ciphertext: Uint8Array): Bytes => framed('gom/signature/v1', 'message', bound(h), ciphertext);

export async function messageKey(contentKey: Bytes, sender: string, clientId: string): Promise<Bytes> {
  const root = await crypto.subtle.importKey('raw', contentKey, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: framed('gom/message/v1', sender, clientId) }, root, 256));
}

const aes = (key: Bytes): Promise<CryptoKey> => crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function sealMessage(contentKey: Bytes, header: Header, content: Content, deviceSecret: Uint8Array): Promise<Envelope> {
  const key = await aes(await messageKey(contentKey, header.sender, header.clientId));
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(header) }, key, utf8(JSON.stringify({ v: 1, ...content })) as Bytes));
  const ciphertext = new Uint8Array(NONCE + sealed.length);
  ciphertext.set(nonce);
  ciphertext.set(sealed, NONCE);
  return { ciphertext, signature: ed25519.sign(signed(header, ciphertext), deviceSecret) as Bytes };
}

/** A decrypted message is another person's input: only what Gom knows is read from it, and anything else is dropped (E2E-5). */
function read(plain: string): Content | null {
  const value = JSON.parse(plain) as { v?: unknown; text?: unknown; sticker?: unknown; box?: unknown } | null;
  if (value === null || value.v !== 1) return null;
  if (typeof value.text === 'string') {
    if (value.text.length > MAX_TEXT || value.sticker !== undefined) return null;
    return { text: value.text, ...(typeof value.box === 'string' ? { box: value.box } : {}) };
  }
  return typeof value.sticker === 'string' && value.sticker.length <= 64 ? { sticker: value.sticker } : null;
}

/** With the key of this one message: what a report hands over. Null when it does not open. */
export async function openWithMessageKey(key: Bytes, header: Header, ciphertext: Bytes): Promise<Content | null> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ciphertext.slice(0, NONCE), additionalData: bound(header) }, await aes(key), ciphertext.slice(NONCE));
    return read(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

/** Null when the signature is not that device's over exactly this message, or it does not open. */
export async function openMessage(contentKey: Bytes, header: Header, envelope: Envelope, devicePublic: Uint8Array): Promise<Content | null> {
  try {
    if (!ed25519.verify(envelope.signature, signed(header, envelope.ciphertext), devicePublic)) return null;
  } catch {
    return null;
  }
  return openWithMessageKey(await messageKey(contentKey, header.sender, header.clientId), header, envelope.ciphertext);
}
