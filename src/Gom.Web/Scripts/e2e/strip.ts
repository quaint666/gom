/**
 * A moving picture is sent as it is (nothing here can write one again), so what a camera or an editor put beside its frames (where,
 * when, with what) is taken out of the bytes before it is sealed (E2E-10, SEC-5). The same parts as the server keeps of one it can
 * read (Uploads/MovingMetadata.cs), byte for byte (tests/vectors/moving-pictures.json).
 */
import type { Bytes } from '../keys/crypto.js';
import { pictureType } from './pictureinfo.js';

const ascii = (b: Bytes, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

function join(parts: Uint8Array[]): Bytes {
  const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}

const colourTable = (packed: number): number => ((packed & 0x80) !== 0 ? 3 * (2 << (packed & 7)) : 0);

/** Kept: the header and colours, each frame and how it is shown, the loop count and the colour profile. */
function gif(b: Bytes): Bytes | null {
  if (b.length < 13) return null;
  let at = 13 + colourTable(b[10]!);
  if (at > b.length) return null;
  const kept: Uint8Array[] = [b.subarray(0, at)];
  while (at < b.length && b[at] !== 0x3b) {
    const start = at;
    let keep: boolean;
    if (b[at] === 0x2c) {
      if (at + 10 > b.length) return null;
      at += 10 + colourTable(b[at + 9]!) + 1;
      keep = true;
    } else if (b[at] === 0x21 && at + 2 < b.length) {
      keep = b[at + 1] === 0xf9 || (b[at + 1] === 0xff && b[at + 2] === 11 && at + 14 <= b.length
        && ['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012'].some((name) => ascii(b, at + 3, name)));
      at += 2;
    } else return null;
    while (at < b.length && b[at] !== 0) at += 1 + b[at]!;
    if (at >= b.length) return null;
    at++;
    if (keep) kept.push(b.subarray(start, at));
  }
  kept.push(Uint8Array.of(0x3b));
  return join(kept);
}

/** A chunk: its name, its length, its data, and a zero byte after data of an odd length. */
function chunk(name: Bytes, data: Uint8Array): Uint8Array[] {
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, data.length, true);
  return [name, size, data, new Uint8Array(data.length & 1)];
}

/** Kept: the chunks that draw it and its colour profile, inside each frame too. Null: a chunk says more than there is. */
function chunks(b: Bytes, inFrame: boolean): Uint8Array[] | null {
  const FRAME_HEADER = 16, EXIF = 0x08, XMP = 0x04;
  const kept: Uint8Array[] = [];
  let at = 0;
  while (b.length - at >= 8) {
    const name = b.subarray(at, at + 4);
    const size = new DataView(b.buffer, b.byteOffset + at + 4, 4).getUint32(0, true);
    if (size > b.length - at - 8) return null;
    const data = b.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size & 1);
    if (ascii(name, 0, 'ANMF') && !inFrame) {
      if (data.length < FRAME_HEADER) return null;
      const inside = chunks(data.subarray(FRAME_HEADER), true);
      if (inside === null) return null;
      kept.push(...chunk(name, join([data.subarray(0, FRAME_HEADER), ...inside])));
    } else if (ascii(name, 0, 'VP8X') && !inFrame) {
      if (data.length < 1) return null;
      const header = data.slice();
      header[0] = header[0]! & ~(EXIF | XMP);
      kept.push(...chunk(name, header));
    } else if (['VP8 ', 'VP8L', 'ALPH', ...(inFrame ? [] : ['ANIM', 'ICCP'])].some((known) => ascii(name, 0, known))) kept.push(...chunk(name, data));
  }
  return kept;
}

/** Kept: the drawing chunks; dropped: EXIF, XMP and any chunk the format does not name. */
function webp(b: Bytes): Bytes | null {
  if (b.length < 12) return null;
  const inside = chunks(b.subarray(12), false);
  if (inside === null) return null;
  const all = join([b.subarray(0, 12), ...inside]);
  new DataView(all.buffer).setUint32(4, all.length - 8, true);
  return all;
}

/** The GIF or WebP without the rest, or null when its parts cannot be walked (it is then not sent). */
export const stripMoving = (b: Bytes): Bytes | null => (pictureType(b) === 'image/gif' ? gif(b) : webp(b));
