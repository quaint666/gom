/**
 * The list of a message's files, sealed inside the signed message (docs/encryption.md §7): each file's key, hash, name and shape.
 * It is sealed under a second key made from the chat's content key, so a report, which carries the message's key, opens the words
 * and no file. What opens is another person's input and goes through a strict reader.
 */
import { fromBase64, toBase64, type Bytes } from '../keys/crypto.js';
import type { Limits } from '../limits.js';
import { bound, framed, type Header } from './envelope.js';
import { cleanName } from './filename.js';

/** What it takes to open one sealed blob: its key and SHA-256 (base64), and its length before it was sealed. */
export interface SealedPart { k: string; sha: string; n: number }
/** One file of a message, as its sender's device describes it. `id`: the upload on the server. `t`: its small version. */
export interface FileRef extends SealedPart {
  id: string; kind: 'image' | 'video' | 'file'; name: string;
  w?: number; h?: number; ms?: number; anim?: true; t?: SealedPart;
}
/** The server's limits a list is held to. */
export type FileLimits = Pick<Limits, 'attachments' | 'imageBytes' | 'videoBytes' | 'fileBytes' | 'posterBytes'>;

const NONCE = 12;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 32 bytes in base64. */
const BYTES32 = /^[A-Za-z0-9+/]{43}=$/;
/** The largest width, height or length taken: what a 32-bit number holds, as the Android app reads them. */
const MOST = 0x7fffffff;

export async function filesKey(contentKey: Bytes, sender: string, clientId: string): Promise<Bytes> {
  const root = await crypto.subtle.importKey('raw', contentKey, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: framed('gom/files-key/v1', sender, clientId) }, root, 256));
}

const aes = (key: Bytes) => crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function sealBox(contentKey: Bytes, header: Header, files: FileRef[]): Promise<string> {
  const key = await aes(await filesKey(contentKey, header.sender, header.clientId));
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(header) }, key, new TextEncoder().encode(JSON.stringify(files))));
  return toBase64(new Uint8Array([...nonce, ...sealed]));
}

const count = (value: unknown, most: number): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= most;

function part(value: Record<string, unknown>, most: number): SealedPart | null {
  const { k, sha, n } = value;
  return typeof k === 'string' && BYTES32.test(k) && typeof sha === 'string' && BYTES32.test(sha) && count(n, most) ? { k, sha, n } : null;
}

/**
 * Only what Gom knows is kept (E2E-5, E2E-49). A file with a required value that is missing or wrong is dropped, as is one past the
 * most a message may carry or with an id already taken; an optional value that is wrong is left out. Null: not a list at all.
 */
function read(value: unknown, limits: FileLimits): FileRef[] | null {
  if (!Array.isArray(value)) return null;
  const most = { image: limits.imageBytes, video: limits.videoBytes, file: limits.fileBytes };
  const files: FileRef[] = [];
  for (const one of value as unknown[]) {
    if (files.length === limits.attachments) break;
    if (typeof one !== 'object' || one === null) continue;
    const given = one as Record<string, unknown>;
    const { id, kind, name, w, h, ms, anim, t } = given;
    if (kind !== 'image' && kind !== 'video' && kind !== 'file') continue;
    const blob = part(given, most[kind]);
    if (blob === null || typeof id !== 'string' || !ID.test(id) || typeof name !== 'string' || files.some((f) => f.id === id)) continue;
    const small = typeof t === 'object' && t !== null ? part(t as Record<string, unknown>, limits.posterBytes) : null;
    files.push({
      id, ...blob, kind, name: cleanName(name),
      ...(count(w, MOST) ? { w } : {}), ...(count(h, MOST) ? { h } : {}), ...(count(ms, MOST) ? { ms } : {}),
      ...(anim === true ? { anim } : {}), ...(small === null ? {} : { t: small }),
    });
  }
  return files;
}

/** Null when it does not open for this message, or is not a list: the words are still shown, and no file of it can be opened. */
export async function openBox(contentKey: Bytes, header: Header, box: string, limits: FileLimits): Promise<FileRef[] | null> {
  try {
    const whole = fromBase64(box);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: whole.slice(0, NONCE), additionalData: bound(header) },
      await aes(await filesKey(contentKey, header.sender, header.clientId)), whole.slice(NONCE));
    return read(JSON.parse(new TextDecoder().decode(plain)), limits);
  } catch {
    return null;
  }
}
