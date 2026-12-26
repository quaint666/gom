/**
 * An MP4 (or QuickTime) read and cleaned on this device, for an encrypted chat, where the server cannot: everything that could say where
 * it was taken comes out as the server takes it out of one it can read (Uploads/Mp4Location.cs, byte for byte), and the times it was made
 * and changed are zeroed too (E2E-10, SEC-26; tests/vectors/mp4-location.json). Nothing moves, so it plays as before. What a video says
 * of its size and length is read here as the server reads it (Uploads/Mp4.cs), as it goes inside the message.
 */
import type { Bytes } from '../keys/crypto.js';

/** The most boxes looked at before giving up: a video recorded in pieces has a few for each piece. */
const MAX_BOXES = 200_000;
const MAX_DEPTH = 8;
/** The longest side taken (8K is 7680). */
const MAX_EDGE = 8192;

const FILM = ['ftyp', 'styp', 'moov', 'moof', 'mdat', 'mfra', 'sidx', 'pdin'];
/** Boxes that say things about the file, wherever they are in the outline. */
const ABOUT = ['udta', 'meta', 'uuid', 'free', 'skip'];
const OUTLINE = ['moov', 'trak', 'mdia', 'minf', 'moof', 'traf'];
/** The boxes that begin with when they were made and changed. */
const TIMED = ['mvhd', 'tkhd', 'mdhd'];

/** `at`: where its header starts; `body`: where what it holds does. */
interface Box { type: string; at: number; body: number; end: number }

class Unreadable extends Error {}
const fail = (): never => { throw new Unreadable(); };

export function isMp4(head: Uint8Array): boolean {
  if (head.length < 12 || String.fromCharCode(...head.subarray(4, 8)) !== 'ftyp') return false;
  const size = new DataView(head.buffer, head.byteOffset).getUint32(0);
  return size >= 8 && size <= 4096;
}

function reader(file: Bytes) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let boxes = 0;
  const u32 = (at: number): number => (at >= 0 && at + 4 <= file.length ? view.getUint32(at) : fail());
  const u64 = (at: number): number => u32(at) * 2 ** 32 + u32(at + 4);
  const name = (at: number): string => (at + 4 <= file.length ? String.fromCharCode(...file.subarray(at, at + 4)) : fail());

  /** The boxes between two places, each read by its header alone. */
  function children(from: number, to: number, depth: number): Box[] {
    if (depth > MAX_DEPTH) fail();
    const found: Box[] = [];
    for (let at = from; at + 8 <= to;) {
      if (++boxes > MAX_BOXES) fail();
      let size = u32(at), body = at + 8;
      if (size === 1) { size = u64(at + 8); body = at + 16; }
      else if (size === 0) size = to - at;
      if (size < body - at || size > to - at) fail();
      found.push({ type: name(at + 4), at, body, end: at + size });
      at += size;
    }
    return found;
  }

  /** What a track holds, as its "mdia/hdlr" names it: "vide", "soun" and so on. */
  function handler(trak: Box): string | null {
    for (const box of children(trak.body, trak.end, 2))
      if (box.type === 'mdia')
        for (const inner of children(box.body, box.end, 3)) if (inner.type === 'hdlr') return name(inner.body + 8);
    return null;
  }

  return { view, u32, u64, name, children, handler };
}

/** The file's own boxes, and where they stop making sense (null: nowhere; a cut-off "mdat" is only pictures and sound). */
function topBoxes(file: Bytes, read: ReturnType<typeof reader>): { boxes: Box[]; broken: number | null } {
  const boxes: Box[] = [];
  for (let at = 0; at < file.length;) {
    if (boxes.length >= MAX_BOXES) fail();
    if (at + 8 > file.length) return { boxes, broken: at };
    let size = read.u32(at), body = at + 8;
    const type = read.name(at + 4);
    if (size === 1 && at + 16 <= file.length) { size = read.u64(at + 8); body = at + 16; }
    else if (size === 0) size = file.length - at;
    if (size < body - at || size > file.length - at) {
      if (type !== 'mdat') return { boxes, broken: at };
      boxes.push({ type, at, body, end: file.length });
      break;
    }
    boxes.push({ type, at, body, end: at + size });
    at += size;
  }
  return { boxes, broken: null };
}

function blank(file: Bytes, box: Box): void {
  file.set([0x66, 0x72, 0x65, 0x65], box.at + 4);   // "free"
  file.fill(0, box.body, box.end);
}

function stripInside(file: Bytes, read: ReturnType<typeof reader>, parent: Box, depth: number): void {
  for (const box of read.children(parent.body, parent.end, depth)) {
    if (ABOUT.includes(box.type)) blank(file, box);
    else if (OUTLINE.includes(box.type)) stripInside(file, read, box, depth + 1);
    else if (TIMED.includes(box.type)) {
      // A version and flags, then the two times: 4 bytes each, or 8 each in version 1.
      const to = box.body + 4 + (file[box.body] === 1 ? 16 : 8);
      if (to > box.end) fail();
      file.fill(0, box.body + 4, to);
    }
  }
}

/** Zeros over a track's samples, found by its tables: how big each is, how many to a chunk, and where each chunk starts. */
function emptySamples(file: Bytes, read: ReturnType<typeof reader>, trak: Box): void {
  const child = (parent: Box | undefined, type: string, depth: number) =>
    parent === undefined ? undefined : read.children(parent.body, parent.end, depth).find((b) => b.type === type);
  const stbl = child(child(child(trak, 'mdia', 2), 'minf', 3), 'stbl', 4);
  if (stbl === undefined) return;
  const tables = read.children(stbl.body, stbl.end, 5);
  const table = (type: string): Box => {
    const box = tables.find((b) => b.type === type);
    return box === undefined || box.end - box.body < 8 ? fail() : box;
  };
  const at = (box: Box, index: number): number => (index + 4 <= box.end - box.body ? read.u32(box.body + index) : fail());

  const sizes = table('stsz');   // the compact "stz2" is not read: such a video is refused
  const wide = tables.some((b) => b.type === 'co64');
  const offsets = table(wide ? 'co64' : 'stco');
  const runs = table('stsc');
  const same = at(sizes, 4), samples = at(sizes, 8), chunks = at(offsets, 4), entries = at(runs, 4);

  let sample = 0, run = 0, left = file.length;
  for (let chunk = 0; chunk < chunks && sample < samples; chunk++) {
    while (run + 1 < entries && at(runs, 8 + (run + 1) * 12) <= chunk + 1) run++;
    const here = Math.min(at(runs, 8 + run * 12 + 4), samples - sample);
    let bytes = 0;
    if (same !== 0) bytes = here * same;
    else for (let i = 0; i < here; i++) bytes += at(sizes, 12 + (sample + i) * 4);
    sample += here;

    const start = wide ? at(offsets, 8 + chunk * 8) * 2 ** 32 + at(offsets, 8 + chunk * 8 + 4) : at(offsets, 8 + chunk * 4);
    const end = Math.min(file.length, start + bytes);
    if (end <= start) continue;
    // Chunks that lie over each other would have this write the file many times over.
    if ((left -= end - start) < 0) fail();
    file.fill(0, start, end);
  }
}

/**
 * A cleaned copy; null for a video this cannot be done to, which is then not to be sent. A file with no picture track (sound alone, a
 * photo in the same box format, not an MP4 at all) comes back as it is.
 */
export function stripMp4(given: Bytes): Bytes | null {
  const file = given.slice();
  try {
    const read = reader(file);
    const { boxes, broken } = topBoxes(file, read);
    const tracks = boxes.filter((b) => b.type === 'moov')
      .flatMap((m) => read.children(m.body, m.end, 1).filter((b) => b.type === 'trak'))
      .map((box) => ({ box, handler: read.handler(box) }));
    if (!tracks.some((t) => t.handler === 'vide')) return file;

    const others = tracks.filter((t) => !['vide', 'soun', 'auxv'].includes(t.handler ?? '')).map((t) => t.box);
    // A video recorded in pieces lists its samples piece by piece, which is not read here.
    if (others.length > 0 && boxes.some((b) => b.type === 'moof')) return null;
    // Whatever follows the pictures and cannot be read is filled with zeros; before them, it cannot be told apart from them.
    if (broken !== null && !boxes.some((b) => b.type === 'mdat')) return null;

    for (const track of others) { emptySamples(file, read, track); blank(file, track); }
    for (const box of boxes) {
      if (!FILM.includes(box.type)) blank(file, box);
      else if (OUTLINE.includes(box.type)) stripInside(file, read, box, 1);
    }
    if (broken !== null) file.fill(0, broken);
    return file;
  } catch (e) {
    if (e instanceof Unreadable || e instanceof RangeError) return null;
    throw e;
  }
}

/** A video's size as shown (turned for a phone held upright) and how long it plays. */
export interface VideoInfo { width: number; height: number; durationMs: number }

function duration(read: ReturnType<typeof reader>, file: Bytes, mvhd: Box): number | null {
  const wide = file[mvhd.body] === 1;
  const scale = read.u32(mvhd.body + (wide ? 20 : 12));
  const length = wide ? read.u64(mvhd.body + 24) : read.u32(mvhd.body + 16);
  if (scale === 0 || length === 0 || length === 0xffffffff || length >= 2 ** 64) return null;
  const ms = (length / scale) * 1000;
  return ms > 0 && ms < 0x7fffffff ? Math.ceil(ms) : null;
}

function pictureSize(read: ReturnType<typeof reader>, file: Bytes, trak: Box): { width: number; height: number } | null {
  if (read.handler(trak) !== 'vide') return null;
  const tkhd = read.children(trak.body, trak.end, 2).find((b) => b.type === 'tkhd');
  if (tkhd === undefined) return null;
  // After the times come a matrix and the width and height in 16.16 fixed point. A matrix whose first number is 0 turns the picture a
  // quarter, so it is shown the other way round.
  const matrix = tkhd.body + (file[tkhd.body] === 1 ? 52 : 40);
  const turned = read.u32(matrix) === 0 && read.u32(matrix + 16) === 0;
  const width = Math.floor(read.u32(matrix + 36) / 65536), height = Math.floor(read.u32(matrix + 40) / 65536);
  return turned ? { width: height, height: width } : { width, height };
}

/** Null when it is not a whole MP4 with a picture track and a length. */
export function videoInfo(file: Bytes): VideoInfo | null {
  try {
    const read = reader(file);
    const moov = read.children(0, file.length, 0).find((b) => b.type === 'moov');
    if (moov === undefined) return null;
    let durationMs: number | null = null;
    let size: { width: number; height: number } | null = null;
    for (const box of read.children(moov.body, moov.end, 1)) {
      if (box.type === 'mvhd') durationMs = duration(read, file, box);
      else if (box.type === 'trak' && size === null) size = pictureSize(read, file, box);
    }
    if (durationMs === null || size === null || size.width <= 0 || size.width > MAX_EDGE || size.height <= 0 || size.height > MAX_EDGE) return null;
    return { ...size, durationMs };
  } catch (e) {
    if (e instanceof Unreadable || e instanceof RangeError) return null;
    throw e;
  }
}

/** Sound alone (an M4A): a track of sound and none of pictures. */
export function isMp4Sound(file: Bytes): boolean {
  if (!isMp4(file)) return false;
  try {
    const read = reader(file);
    const moov = read.children(0, file.length, 0).find((b) => b.type === 'moov');
    if (moov === undefined) return false;
    const handlers = read.children(moov.body, moov.end, 1).filter((b) => b.type === 'trak').map((b) => read.handler(b));
    return handlers.includes('soun') && !handlers.includes('vide');
  } catch (e) {
    if (e instanceof Unreadable || e instanceof RangeError) return false;
    throw e;
  }
}
