/**
 * One sealed file (docs/encryption.md §7): the file in chunks, each sealed with AES-256-GCM under a key of this blob's own, with no
 * header. A chunk's nonce is its place and whether it is the last, so chunks cannot be left out, added or moved. The Android app
 * makes the same bytes (tests/vectors/encrypted-files.json).
 */
import type { Bytes } from '../keys/crypto.js';

/** The format's, and the server's in its size check: the plain bytes of one chunk, and the tag each one gains. */
const CHUNK = 65_536, TAG = 16;
const AAD = new TextEncoder().encode('gom/blob/v1');

export interface SealedBlob { sealed: Bytes; key: Bytes; sha: Bytes }

const sealedLength = (n: number): number => n + TAG * Math.ceil(n / CHUNK);

function chunkNonce(at: number, last: boolean): Bytes {
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setUint32(7, at);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

const aes = (key: Bytes) => crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
const hash = async (bytes: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

/**
 * The key is made here and nowhere else, so no two blobs share one. A retry sends the same `sealed` again; sealing again takes a
 * new key.
 */
export async function sealBlob(plain: Bytes): Promise<SealedBlob> {
  if (plain.length === 0) throw new Error('An empty file is not sealed.');
  const key = crypto.getRandomValues(new Uint8Array(32));
  const secret = await aes(key);
  const sealed = new Uint8Array(sealedLength(plain.length));
  const chunks = Math.ceil(plain.length / CHUNK);
  for (let at = 0; at < chunks; at++) {
    const chunk = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: chunkNonce(at, at === chunks - 1), additionalData: AAD }, secret, plain.subarray(at * CHUNK, (at + 1) * CHUNK));
    sealed.set(new Uint8Array(chunk), at * (CHUNK + TAG));
  }
  return { sealed, key, sha: await hash(sealed) };
}

/**
 * The whole file, or nothing: null when the length is not that of `n` bytes sealed, the blob is not the one `sha` names, or any
 * chunk does not open in its place (the last one as the last).
 */
export async function openBlob(sealed: Bytes, key: Bytes, sha: Bytes, n: number): Promise<Bytes | null> {
  if (!Number.isSafeInteger(n) || n <= 0 || sealed.length !== sealedLength(n)) return null;
  const found = await hash(sealed);
  if (sha.length !== found.length || found.some((byte, i) => byte !== sha[i])) return null;
  try {
    const secret = await aes(key);
    const plain = new Uint8Array(n);
    const chunks = Math.ceil(n / CHUNK);
    for (let at = 0; at < chunks; at++) {
      const chunk = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: chunkNonce(at, at === chunks - 1), additionalData: AAD }, secret, sealed.subarray(at * (CHUNK + TAG), (at + 1) * (CHUNK + TAG)));
      plain.set(new Uint8Array(chunk), at * CHUNK);
    }
    return plain;
  } catch {
    return null;
  }
}
