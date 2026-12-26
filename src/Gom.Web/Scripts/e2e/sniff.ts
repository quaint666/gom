/**
 * What an opened video or file is shown as, found from its first bytes alone (E2E-5): an MP4 video, a sound of the list, or else bytes
 * to save, never a page. The sounds are told apart as the server tells them (Uploads/Audio.cs).
 */
import type { Bytes } from '../keys/crypto.js';
import { isMp4, isMp4Sound } from './mp4.js';

export const PLAIN = 'application/octet-stream';

const ascii = (b: Bytes, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

export function soundType(b: Bytes): string | null {
  if (b.length < 12) return null;
  if (ascii(b, 0, 'ID3')) return 'audio/mpeg';
  if (ascii(b, 0, 'OggS')) return 'audio/ogg';
  if (ascii(b, 0, 'fLaC')) return 'audio/flac';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return 'audio/wav';
  if (b[0] === 0xff && (b[1]! & 0xf6) === 0xf0) return 'audio/aac';
  if (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x18) !== 0x08 && (b[1]! & 0x06) !== 0 && (b[1]! & 0x06) !== 0x06 && (b[2]! & 0xf0) !== 0xf0 && (b[2]! & 0x0c) !== 0x0c)
    return 'audio/mpeg';
  return isMp4Sound(b) ? 'audio/mp4' : null;
}

export const shownType = (kind: 'video' | 'file', b: Bytes): string => (kind === 'video' ? (isMp4(b) ? 'video/mp4' : PLAIN) : soundType(b) ?? PLAIN);
