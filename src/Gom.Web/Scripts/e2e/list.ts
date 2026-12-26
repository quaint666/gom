/**
 * A group's member list: the group context extension that says who the group's keys are for, under which account key each, and
 * from which key number each may read. It is signed with the rest of the group's state, so only a member's commit changes it.
 * The bytes are the same in every client (tests/vectors/group-keys.json):
 * 0x01, base (u32), count (u16), then for each person by ascending id: id (16 bytes), key length (0 or 32), key, first number (u32).
 */
import { fromBase64, toBase64, type Bytes } from '../keys/crypto.js';

/** Private use. In every device's capabilities and in a group's `required_capabilities`. */
export const LIST = 0xf0a0;
const VERSION = 1, HEAD = 7, ID = 16, KEY = 32, MAX_U32 = 0xffff_ffff;

/** `key`: the account key, base64; null for a person who has set none up yet. `first`: the first key number they may read. */
export interface Entry { key: string | null; first: number }
/** `base`: what the epoch counts on from, 0 until the keys are started again. */
export interface MemberList { base: number; people: Map<string, Entry> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function encodeList({ base, people }: MemberList): Bytes {
  const out: number[] = [VERSION];
  const u32 = (n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > MAX_U32) throw new Error('not a key number');
    out.push(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  };
  u32(base);
  out.push(people.size >> 8, people.size & 255);
  for (const id of [...people.keys()].sort()) {
    if (!UUID.test(id)) throw new Error('not a person’s id');
    const { key, first } = people.get(id)!;
    const bytes = key === null ? new Uint8Array() : fromBase64(key);
    if (key !== null && bytes.length !== KEY) throw new Error('not an account key');
    out.push(...id.replaceAll('-', '').match(/../g)!.map((hex) => Number.parseInt(hex, 16)), bytes.length, ...bytes);
    u32(first);
  }
  return new Uint8Array(out);
}

/** Strict: anything but exactly what {@link encodeList} writes throws. */
export function decodeList(bytes: Uint8Array): MemberList {
  if (bytes.length < HEAD || bytes[0] !== VERSION) throw new Error('not a member list');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const people = new Map<string, Entry>();
  let at = HEAD, last = '';
  for (let left = view.getUint16(5); left > 0; left--) {
    const length = bytes[at + ID];
    if ((length !== 0 && length !== KEY) || at + ID + 1 + length + 4 > bytes.length) throw new Error('not a member list');
    const hex = [...bytes.subarray(at, at + ID)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    if (id <= last) throw new Error('not a member list: out of order');
    at += ID + 1;
    const key = length === 0 ? null : toBase64(new Uint8Array(bytes.subarray(at, at + length)));
    people.set(last = id, { key, first: view.getUint32(at + length) });
    at += length + 4;
  }
  if (at !== bytes.length) throw new Error('not a member list: bytes after it');
  return { base: view.getUint32(1), people };
}
