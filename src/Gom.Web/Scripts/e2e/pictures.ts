/**
 * A picture made ready for an encrypted chat, on this device, as the server makes one it can read (MED-2, MED-8): a still one is drawn
 * again, upright and scaled, so nothing of the original file is kept; a moving one keeps its frames and loses what is beside them.
 */
import type { ErrorCode } from '../api.js';
import type { Bytes } from '../keys/crypto.js';
import type { Limits } from '../limits.js';
import { CEILING } from './box.js';
import { pictureInfo, pictureType } from './pictureinfo.js';
import { stripMoving } from './strip.js';

export interface Drawn { bytes: Bytes; type: string; width: number; height: number }
/** The picture (its first frame) no larger than `edge` on its longer side, written as `type` where the browser can; null when it cannot be read. */
export type Draw = (source: Blob, edge: number, type: 'image/webp' | 'image/jpeg', quality: number) => Promise<Drawn | null>;

export const canvasDraw = async (source: Blob | ImageData, edge: number, type: 'image/webp' | 'image/jpeg', quality: number): Promise<Drawn | null> => {
  let bitmap: ImageBitmap;
  // It is turned upright as the file says.
  try { bitmap = await createImageBitmap(source); } catch { return null; }
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const paint = canvas.getContext('2d');
  if (paint === null) { bitmap.close(); return null; }
  paint.imageSmoothingQuality = 'high';
  // JPEG has no see-through: white stands behind.
  if (type === 'image/jpeg') { paint.fillStyle = 'white'; paint.fillRect(0, 0, canvas.width, canvas.height); }
  paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  return blob === null ? null : { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type, width: canvas.width, height: canvas.height };
};

/** What is sealed and sent: the picture and its small version, and what the message says of them. */
export interface Picture { main: Bytes; small: Bytes; width: number; height: number; anim?: true; name: string }

export type PictureLimits = Pick<Limits, 'imageBytes' | 'animatedBytes' | 'imagePixels' | 'animatedFrames' | 'animatedPixels' | 'imageEdge' | 'thumbEdge' | 'imageQuality' | 'thumbQuality'>;

const named = (name: string, extension: string): string => `${name.replace(/\.[^./\\]*$/, '') || 'image'}.${extension}`;

/**
 * The picture, or why it is not sent. A file that is not a picture by its first bytes is media.ts's (refused here). The limits are the
 * server's, never past what a receiving device shows.
 */
export async function preparePicture(file: File, limits: PictureLimits, draw: Draw = canvasDraw): Promise<Picture | ErrorCode> {
  // The first bytes say what it is, before the whole of it is read.
  if (pictureType(new Uint8Array(await file.slice(0, 16).arrayBuffer())) === null) return 'invalid_image';
  if (file.size > Math.min(limits.imageBytes, CEILING.bytes)) return 'too_large';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = pictureInfo(bytes);
  if (info === null) return 'invalid_image';
  const pixels = info.width * info.height;
  if (pixels > Math.min(limits.imagePixels, CEILING.pixels)) return 'image_dimensions';
  const moving = info.frames > 1 && (info.type === 'image/gif' || info.type === 'image/webp');

  const small = async (source: Bytes, type: string): Promise<Drawn | null> => {
    const wanted = type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    const blob = new Blob([source], { type });
    const first = await draw(blob, limits.thumbEdge, wanted, limits.thumbQuality / 100);
    // A canvas asked for WebP may answer with PNG.
    return first === null || first.type === wanted ? first : draw(blob, limits.thumbEdge, 'image/jpeg', limits.thumbQuality / 100);
  };

  if (moving) {
    if (file.size > limits.animatedBytes) return 'animated_too_large';
    if (info.frames > Math.min(limits.animatedFrames, CEILING.frames) || pixels * info.frames > Math.min(limits.animatedPixels, CEILING.framePixels)) return 'image_dimensions';
    const stripped = stripMoving(bytes);
    const still = stripped === null ? null : await small(stripped, info.type);
    return stripped === null || still === null ? 'invalid_image'
      : { main: stripped, small: still.bytes, width: info.width, height: info.height, anim: true, name: named(file.name, info.type === 'image/gif' ? 'gif' : 'webp') };
  }

  let main = await draw(file, limits.imageEdge, 'image/webp', limits.imageQuality / 100);
  if (main !== null && main.type !== 'image/webp') main = await draw(file, limits.imageEdge, 'image/jpeg', limits.imageQuality / 100);
  if (main === null || (main.type !== 'image/webp' && main.type !== 'image/jpeg')) return 'invalid_image';
  const still = await small(main.bytes, main.type);
  return still === null ? 'invalid_image'
    : { main: main.bytes, small: still.bytes, width: main.width, height: main.height, name: named(file.name, main.type === 'image/webp' ? 'webp' : 'jpg') };
}
