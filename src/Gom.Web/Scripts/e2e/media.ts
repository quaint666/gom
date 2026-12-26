/**
 * A video or a file made ready for an encrypted chat, on this device: a video loses everything that says where and when it was taken
 * before it is sealed, and is not sent when that cannot be done (E2E-10, SEC-26). Pictures are pictures.ts's.
 */
import type { ErrorCode } from '../api.js';
import type { Bytes } from '../keys/crypto.js';
import type { Limits } from '../limits.js';
import { CEILING } from './box.js';
import { cleanName } from './filename.js';
import { isMp4, isMp4Sound, stripMp4, videoInfo } from './mp4.js';
import { canvasDraw, type Draw } from './pictures.js';

/** What is sealed and sent: the bytes, a video's still picture, and what the message says of them. */
export interface Media { kind: 'video' | 'file'; main: Bytes; small?: Bytes; name: string; width?: number; height?: number; durationMs?: number }

export type MediaLimits = Pick<Limits, 'videoBytes' | 'fileBytes' | 'posterBytes' | 'thumbEdge' | 'thumbQuality'>;

const ascii = (b: Bytes, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** A photo in a format nothing here can take its data out of: HEIC, HEIF and AVIF (the same box format as MP4), TIFF and camera raw. */
const otherPicture = (b: Bytes): boolean =>
  (ascii(b, 4, 'ftyp') && ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis'].some((brand) => ascii(b, 8, brand)))
  || ascii(b, 0, 'II*\0') || ascii(b, 0, 'MM\0*');

/** What says it is an MP4 video. */
const saysMp4Video = (file: File): boolean => !file.type.startsWith('audio/') && (file.type.startsWith('video/') || /\.(mp4|m4v|mov)$/i.test(file.name));

/** A video that is not an MP4: WebM and Matroska, AVI, FLV, or one that says so itself. Its location cannot be taken out here. */
const otherVideo = (b: Bytes, file: File): boolean => !file.type.startsWith('audio/') && (file.type.startsWith('video/')
  || /\.(webm|mkv|avi|wmv|flv|mpe?g|m2ts|mts|3gp|ogv)$/i.test(file.name)
  || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) || (ascii(b, 0, 'RIFF') && ascii(b, 8, 'AVI ')) || ascii(b, 0, 'FLV'));

/** A still picture for a video: drawn again at the small size, as WebP where this browser writes it. */
async function still(poster: Blob, limits: MediaLimits, draw: Draw): Promise<Bytes | undefined> {
  let drawn = await draw(poster, limits.thumbEdge, 'image/webp', limits.thumbQuality / 100);
  if (drawn !== null && drawn.type !== 'image/webp') drawn = await draw(poster, limits.thumbEdge, 'image/jpeg', limits.thumbQuality / 100);
  return drawn !== null && (drawn.type === 'image/webp' || drawn.type === 'image/jpeg') && drawn.bytes.length <= limits.posterBytes ? drawn.bytes : undefined;
}

export async function prepareMedia(file: File, poster: Blob | null, limits: MediaLimits, draw: Draw = canvasDraw): Promise<Media | ErrorCode> {
  if (file.size === 0) return 'empty_upload';
  // Too large for any kind: not read at all.
  if (file.size > Math.min(Math.max(limits.videoBytes, limits.fileBytes), CEILING.bytes)) return 'too_large';
  const given = new Uint8Array(await file.arrayBuffer());
  const name = cleanName(file.name);

  if (otherPicture(given)) return 'invalid_image';
  const main = isMp4(given) ? stripMp4(given) : given;
  if (main === null || (!isMp4(given) && otherVideo(given, file))) return 'location_stays';
  const info = isMp4(main) ? videoInfo(main) : null;
  // One that says it is a video and cannot be read as one: nothing says what is left in it.
  if (info === null && isMp4(main) && saysMp4Video(file) && !isMp4Sound(main)) return 'location_stays';
  if (info === null) return main.length > limits.fileBytes ? 'too_large' : { kind: 'file', main, name };
  if (main.length > limits.videoBytes) return 'video_too_large';
  const small = poster === null ? undefined : await still(poster, limits, draw);
  return { kind: 'video', main, name, ...info, ...(small === undefined ? {} : { small }) };
}
