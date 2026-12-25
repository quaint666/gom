/** The safety number two people compare (docs/encryption.md §4): made from both account keys, so both sides get the same one. */
import { framed } from './envelope.js';

/** What a chat's page shows of the other person's key. */
export interface Safety {
  /** Null while the other has no keys. */
  number: string | null;
  verified: boolean;
  /** For a verified person whose key changed: the number with the new key, waiting to be approved. */
  waiting: string | null;
}

export interface Side { id: string; key: string }
const GROUPS = 12, BYTES = 5;

/** Sixty digits, in twelve groups of five. */
export async function safetyNumber(a: Side, b: Side): Promise<string> {
  const [first, second] = a.id < b.id ? [a, b] : [b, a];
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-512', framed('gom/safety/v1', first.id, first.key, second.id, second.key).slice()));
  return Array.from({ length: GROUPS }, (_, group) => {
    let value = 0;
    for (let at = group * BYTES; at < (group + 1) * BYTES; at++) value = value * 256 + hash[at]!;
    return String(value % 100_000).padStart(5, '0');
  }).join(' ');
}
