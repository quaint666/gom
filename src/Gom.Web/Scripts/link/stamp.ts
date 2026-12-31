/**
 * The stamps of a scanned computer's code (docs/encryption.md §5): HMAC-SHA256 with the secret in the code, which the server never
 * sees, over a label, the person, the request and the bytes it vouches for.
 */
import type { Bytes } from '../keys/crypto.js';

export const STAMP_BYTES = 32;

export interface Stamped { secret: Bytes; label: string; userId: string; requestId: string }

async function prepare({ secret, label, userId, requestId }: Stamped, parts: Uint8Array[]): Promise<{ key: CryptoKey; message: Bytes }> {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const all = [new TextEncoder().encode(`${label}\n${userId}\n${requestId}\n`), ...parts];
  const message = new Uint8Array(all.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of all) { message.set(part, at); at += part.length; }
  return { key, message };
}

export async function stamp(of: Stamped, ...parts: Uint8Array[]): Promise<Bytes> {
  const { key, message } = await prepare(of, parts);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
}

export async function stampFits(of: Stamped, mac: Uint8Array, ...parts: Uint8Array[]): Promise<boolean> {
  const { key, message } = await prepare(of, parts);
  return crypto.subtle.verify('HMAC', key, mac.slice(), message);
}
