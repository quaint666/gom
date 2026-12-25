/** A content key as the person's backup keeps it on the server: sealed under their backup key, bound to the person, chat and number. */
import { fromBase64, toBase64, type Bytes } from '../keys/crypto.js';
import { framed } from './envelope.js';

const NONCE = 12;
const bound = (userId: string, chat: string, number: number) => framed('gom/content-key/v1', userId, chat, String(number));
const aes = (backupKey: Bytes) => crypto.subtle.importKey('raw', backupKey, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function sealRow(backupKey: Bytes, userId: string, chat: string, number: number, key: Bytes): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(userId, chat, number) }, await aes(backupKey), key));
  return toBase64(new Uint8Array([...nonce, ...sealed]));
}

/** Null when it was not sealed under this key for this person, chat and number. */
export async function openRow(backupKey: Bytes, userId: string, chat: string, number: number, sealed: string): Promise<Bytes | null> {
  try {
    const whole = fromBase64(sealed);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: whole.slice(0, NONCE), additionalData: bound(userId, chat, number) }, await aes(backupKey), whole.slice(NONCE)));
  } catch {
    return null;
  }
}
