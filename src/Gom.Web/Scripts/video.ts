// Makes a video picked on this device ready to send, on this device: an MP4 (H.264 pictures, AAC sound) no larger than 720p and
// within the server's limit (videoPlan.ts), which every browser plays, and its first picture to show before it plays. Built as its
// own file (video.js) and loaded only when someone picks a video, so pages do not carry it. The work is done by the device's own
// video encoder (WebCodecs), through Mediabunny. What cannot be encoded again is copied here into a clean file, and a picture in a
// format the server and encrypted chats cannot clean is drawn again as a JPEG, so those are here too.
import { BlobSource, BufferTarget, CanvasSink, Conversion, Input, MATROSKA, MP4, Mp4OutputFormat, Output, QTFF, WEBM, type InputVideoTrack } from 'mediabunny';
import { stripMp4 } from './e2e/mp4.js';
import { canvasDraw } from './e2e/pictures.js';
import { openHeic, type HeicLimits } from './heic/open.js';
import type { PreparedVideo } from './pages/chat.js';
import { videoPlan } from './videoPlan.js';

// Mediabunny's workers are started from Gom's own file: the content policy lets no worker run from text built on the page (blob:), which
// a video with transparency would otherwise need.
const worker = typeof document === 'undefined' ? undefined : document.body?.dataset['videoWorkerScript'];
if (worker) (globalThis as unknown as Record<symbol, string>)[Symbol.for('mediabunny:workerUrl')] = worker;

/** An MP4 (or a QuickTime that says so first): the server, or this device for an encrypted chat, takes its location out where it lies. */
const saysMp4 = async (file: Blob): Promise<boolean> => new TextDecoder('latin1').decode(await file.slice(4, 8).arrayBuffer()) === 'ftyp';

const stem = (name: string, otherwise: string): string => name.replace(/\.[^./]*$/, '') || otherwise;

/**
 * A picked file as it may go without a video being made ready: an AVIF, HEIC or TIFF drawn again as a JPEG (MED-27), an MP4 as it is,
 * any other video only as a clean copy (SEC-30). Null when it cannot go.
 */
export async function asSent(file: File, limits: { imageEdge: number; imageQuality: number } & HeicLimits, draw: typeof canvasDraw = canvasDraw, heic = openHeic): Promise<File | null> {
  if (/^image\//.test(file.type) || /\.(avif|hei[cf]|tiff?)$/i.test(file.name)) {
    const jpeg = (source: Blob | ImageData) => draw(source, limits.imageEdge, 'image/jpeg', limits.imageQuality / 100);
    let drawn = await jpeg(file);
    // A HEIC this browser cannot read is decoded by the library Gom carries (MED-27).
    if (drawn === null && (/^image\/hei/.test(file.type) || /\.hei[cf]$/i.test(file.name))) {
      const pixels = await heic(file, limits);
      if (pixels !== null) drawn = await jpeg(new ImageData(pixels.data, pixels.width, pixels.height));
    }
    if (drawn !== null) return new File([drawn.bytes], `${stem(file.name, 'image')}.jpg`, { type: drawn.type });
    // A TIFF this device cannot read goes as it is (a plain chat keeps it as a file, an encrypted one refuses it); the others do not go.
    return file.type === 'image/tiff' || /\.tiff?$/i.test(file.name) ? file : null;
  }
  // Source code is called video/mp2t by some systems: without a transport stream's first byte it is no video.
  const source = file.type === 'video/mp2t' && new Uint8Array(await file.slice(0, 1).arrayBuffer())[0] !== 0x47;
  return source || await saysMp4(file) ? file : copied(file);
}

/** A new MP4 holding the video's pictures and sound, copied over as they are, with nothing the original says about itself. */
async function copied(file: File): Promise<File | null> {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] });
  try {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const conversion = await Conversion.init({ input, output, showWarnings: false, tags: {}, copy: { mode: 'forced' } });
    if (!conversion.isValid || conversion.discardedTracks.length > 0) return null;
    await conversion.execute();
    const bytes = cleaned(output.target);
    if (bytes === null) return null;
    const [ending, type] = await input.getPrimaryVideoTrack() === null ? ['m4a', 'audio/mp4'] : ['mp4', 'video/mp4'];
    return new File([bytes], `${stem(file.name, 'video')}.${ending}`, { type });
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** The MP4 just written, without the names a track was given, which are copied over though no tags are (SEC-26). */
const cleaned = (target: BufferTarget) => (target.buffer === null ? null : stripMp4(new Uint8Array(target.buffer)));

/** The still picture: its longer side (the server makes it smaller again). */
const POSTER_EDGE = 640;

/**
 * The video made ready within maxBytes; 'too_long' when it could not fit at any size; null when this device cannot do it (no video
 * encoder, a format it cannot read, or a track it would have to drop). Either way the caller sends the original if it is small enough. The pictures
 * are always encoded again, to the bitrate the plan chose.
 */
export async function prepareVideo(file: File, onProgress: (fraction: number) => void, maxBytes: number): Promise<PreparedVideo | 'too_long' | null> {
  // What phones and cameras record: MP4, QuickTime (an iPhone's .mov), WebM and Matroska. Other formats go as they are.
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (track === null) return null;
    const sound = await input.getPrimaryAudioTrack();
    const plan = videoPlan(track.displayWidth, track.displayHeight, await input.computeDuration(), maxBytes, sound !== null);
    if (plan === null) return 'too_long';
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input, output, showWarnings: false,
      // Nothing the original says about itself goes along: a phone writes where it was taken there (SEC-26).
      tags: {},
      video: { width: plan.width, height: plan.height, fit: 'contain', codec: 'avc', bitrate: plan.bitrate },
      // No quality or bitrate asked of the sound: AAC sound (what phones record) is then copied as it is, which needs no AAC encoder
      // (Chrome on Linux has none); other sound is encoded to AAC where the device can.
      audio: { codec: 'aac' },
    });
    // A track left out (sound this device cannot encode, say) would make a different video from the one chosen.
    if (!conversion.isValid || conversion.discardedTracks.length > 0) return null;
    conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    const bytes = cleaned(output.target);
    if (bytes === null) return null;
    return { video: new Blob([bytes], { type: 'video/mp4' }), poster: await firstPicture(track) };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** The video's first picture as a JPEG, or null when it cannot be had (the video still goes). */
async function firstPicture(track: InputVideoTrack): Promise<Blob | null> {
  try {
    const scale = Math.min(1, POSTER_EDGE / Math.max(track.displayWidth, track.displayHeight));
    const sink = new CanvasSink(track, { width: Math.round(track.displayWidth * scale), height: Math.round(track.displayHeight * scale), fit: 'contain' });
    const frame = await sink.getCanvas(await track.getFirstTimestamp());
    if (frame === null) return null;
    const canvas = frame.canvas;
    return canvas instanceof HTMLCanvasElement
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
      : await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  } catch {
    return null;
  }
}
