/**
 * A picture known by its first bytes, its size and how many frames it has, read from its headers before anything decodes it: a few
 * kilobytes can describe a picture of many gigabytes (E2E-10).
 */
import type { Bytes } from '../keys/crypto.js';

export type PictureType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
export interface PictureInfo { type: PictureType; width: number; height: number; frames: number }

const ascii = (b: Bytes, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** What the first bytes say it is, or null when it is not a picture. */
export function pictureType(b: Bytes): PictureType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 'PNG\r\n\x1a\n')) return 'image/png';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  return ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') ? 'image/gif' : null;
}

type Size = Omit<PictureInfo, 'type'>;

function jpeg(b: Bytes, view: DataView): Size | null {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { at += 2; continue; }
    // A start of frame: every marker from C0 to CF but the three that are tables.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return at + 9 <= b.length ? { height: view.getUint16(at + 5), width: view.getUint16(at + 7), frames: 1 } : null;
    if (marker === 0xda) return null;
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** A GIF's screen and frames. A frame reaching past the screen counts, as a decoder may make room for it. */
function gif(b: Bytes, view: DataView): Size | null {
  if (b.length < 13) return null;
  const table = (packed: number): number => ((packed & 0x80) !== 0 ? 3 * (2 << (packed & 7)) : 0);
  let width = view.getUint16(6, true), height = view.getUint16(8, true), frames = 0;
  let at = 13 + table(b[10]!);
  while (at < b.length && b[at] !== 0x3b) {
    if (b[at] === 0x2c) {
      if (at + 10 > b.length) return null;
      width = Math.max(width, view.getUint16(at + 1, true) + view.getUint16(at + 5, true));
      height = Math.max(height, view.getUint16(at + 3, true) + view.getUint16(at + 7, true));
      frames++;
      at += 10 + table(b[at + 9]!) + 1;
    } else if (b[at] === 0x21) at += 2;
    else return null;
    while (at < b.length && b[at] !== 0) at += 1 + b[at]!;
    if (at >= b.length) return null;
    at++;
  }
  return frames === 0 ? null : { width, height, frames };
}

/** A WebP's canvas and pictures, the largest of what its parts say. */
function webp(b: Bytes, view: DataView): Size | null {
  let width = 0, height = 0, frames = 0;
  const take = (w: number, h: number) => { width = Math.max(width, w); height = Math.max(height, h); };
  const u24 = (at: number): number => view.getUint16(at, true) + (b[at + 2]! << 16);
  for (let at = 12; at + 8 <= b.length;) {
    const size = view.getUint32(at + 4, true), data = at + 8;
    if (size > b.length - data) return null;
    if (ascii(b, at, 'VP8X') && size >= 10) take(u24(data + 4) + 1, u24(data + 7) + 1);
    else if (ascii(b, at, 'ANMF')) frames++;
    else if (ascii(b, at, 'VP8 ') && size >= 10) take(view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff);
    else if (ascii(b, at, 'VP8L') && size >= 5) {
      const bits = view.getUint32(data + 1, true);
      take((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    at = data + size + (size & 1);
  }
  return { width, height, frames: Math.max(1, frames) };
}

/** Null when it is not a picture, or its headers cannot be walked. */
export function pictureInfo(b: Bytes): PictureInfo | null {
  const type = pictureType(b);
  if (type === null) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const size = type === 'image/jpeg' ? jpeg(b, view) : type === 'image/gif' ? gif(b, view) : type === 'image/webp' ? webp(b, view)
    : b.length >= 24 && ascii(b, 12, 'IHDR') ? { width: view.getUint32(16), height: view.getUint32(20), frames: 1 } : null;
  return size === null || size.width === 0 || size.height === 0 ? null : { type, ...size };
}
