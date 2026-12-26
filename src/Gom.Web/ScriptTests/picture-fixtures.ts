/** The smallest headers that say what a picture is and how large, for tests that never decode one. */
import type { Bytes } from '../Scripts/keys/crypto.js';

const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number): number[] => [n & 255, n >> 8];
const u32 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
const big32 = (n: number): number[] => u32(n).reverse();
const u24 = (n: number): number[] => u16(n & 0xffff).concat(n >> 16);
export const chunk = (name: string, data: number[]): number[] => [...text(name), ...u32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
export const riff = (...chunks: number[][]): Bytes => {
  const inside = [...text('WEBP'), ...chunks.flat()];
  return Uint8Array.from([...text('RIFF'), ...u32(inside.length), ...inside]);
};
export const webp = (width: number, height: number, ...more: number[][]): Bytes => riff(chunk('VP8X', [0, 0, 0, 0, ...u24(width - 1), ...u24(height - 1)]), ...more);
export const png = (width: number, height: number): Bytes => Uint8Array.from([0x89, ...text('PNG\r\n\x1a\n'), ...big32(13), ...text('IHDR'), ...big32(width), ...big32(height), 8, 6, 0, 0, 0]);
export const jpeg = (width: number, height: number): Bytes => Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2, 0xff, 0xc2, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
/** `frames` frames of one pixel on a screen of this size, with a comment that says where it was made. */
export const gif = (width: number, height: number, frames: number): Bytes => Uint8Array.from([
  ...text('GIF89a'), ...u16(width), ...u16(height), 0, 0, 0,
  0x21, 0xfe, 5, ...text('Hanoi'), 0,
  ...Array.from({ length: frames }, () => [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0]).flat(),
  0x3b,
]);
