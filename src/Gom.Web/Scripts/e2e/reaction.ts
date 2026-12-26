/**
 * One person's reaction in an encrypted chat: the emoji sealed under a key of its own, made from the chat's content key for that
 * person and message, filled out so that all are the same length, and signed by their device (E2E-78). The Android app holds the same.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import type { Bytes } from '../keys/crypto.js';
import { EMOJI } from '../reactionset.js';
import { framed } from './envelope.js';

/** What a reaction is bound to. */
export interface About { chat: string; messageId: string; reactor: string; keyNumber: number }

const NONCE = 12;
/** Every emoji of the list fits, filled with zero bytes up to here. */
const LENGTH = 16;

const bound = (a: About): Bytes => framed(a.chat, a.messageId, a.reactor, String(a.keyNumber));
const signed = (a: About, sealed: Uint8Array): Bytes => framed('gom/signature/v1', 'reaction', bound(a), sealed);

async function keyFor(contentKey: Bytes, a: About): Promise<CryptoKey> {
  const root = await crypto.subtle.importKey('raw', contentKey, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: framed('gom/reaction-key/v1', a.reactor, a.messageId) },
    root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealReaction(contentKey: Bytes, about: About, emoji: string, deviceSecret: Uint8Array): Promise<{ sealed: Bytes; signature: Bytes }> {
  const plain = new Uint8Array(LENGTH);
  plain.set(new TextEncoder().encode(emoji));
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(about) }, await keyFor(contentKey, about), plain));
  const sealed = new Uint8Array([...nonce, ...out]);
  return { sealed, signature: ed25519.sign(signed(about, sealed), deviceSecret) as Bytes };
}

/** Null when it is not what that device signed for this message and person, does not open, or is none of the six. */
export async function openReaction(contentKey: Bytes, about: About, sealed: Bytes, signature: Bytes, devicePublic: Uint8Array): Promise<string | null> {
  try {
    if (!ed25519.verify(signature, signed(about, sealed), devicePublic)) return null;
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, NONCE), additionalData: bound(about) },
      await keyFor(contentKey, about), sealed.slice(NONCE)));
    if (plain.length !== LENGTH) return null;
    const emoji = new TextDecoder().decode(plain).replace(/\0+$/, '');
    return (EMOJI as readonly string[]).includes(emoji) ? emoji : null;
  } catch {
    return null;
  }
}
