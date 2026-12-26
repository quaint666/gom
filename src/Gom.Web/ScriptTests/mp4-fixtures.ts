/** The MP4s every side is checked against (tests/vectors/mp4-location.json). */
import { readFileSync } from 'node:fs';
import type { Bytes } from '../Scripts/keys/crypto.js';

const bytes = (base64: string): Bytes => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const read = JSON.parse(readFileSync('../../tests/vectors/mp4-location.json', 'utf8')) as { cases: { says: string; given: string; server: string | null; client: string | null }[] };

export const cases = read.cases.map((c) => ({ says: c.says, given: bytes(c.given), client: c.client === null ? null : bytes(c.client) }));
export function vector(says: string): { given: Bytes; client: Bytes } {
  const found = cases.find((c) => c.says.startsWith(says))!;
  return { given: found.given, client: found.client! };
}
