import { describe, expect, it, vi } from 'vitest';
import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny';
import type { HeldAttachment } from '../Scripts/api.js';
import { sealBlob } from '../Scripts/e2e/blob.js';
import { createFiles } from '../Scripts/e2e/files.js';
import { toBase64 } from '../Scripts/keys/crypto.js';
import { ok } from './helpers.js';
import { prepareMedia, type MediaLimits } from '../Scripts/e2e/media.js';
import { stripMp4, videoInfo } from '../Scripts/e2e/mp4.js';
import type { Draw } from '../Scripts/e2e/pictures.js';
import { shownType } from '../Scripts/e2e/sniff.js';
import { cases, vector } from './mp4-fixtures.js';
import { webp } from './picture-fixtures.js';

const limits: MediaLimits = { videoBytes: 10_000, fileBytes: 4_000, posterBytes: 100, thumbEdge: 400, thumbQuality: 70 };
const draw: Draw = async (_source, edge) => ({ bytes: webp(edge, 1), type: 'image/webp', width: edge, height: 1 });
const file = (data: BlobPart, name: string, type = '') => new File([data], name, { type });
const bytes = (...parts: (string | number)[]): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'number' ? [p] : [...p].map((c) => c.charCodeAt(0)))));
const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const prepare = (f: File, poster: Blob | null = null) => prepareMedia(f, poster, limits, draw);

describe('what is taken out of a video before it is sealed', () => {
  it.each(cases.map((c) => [c.says, c] as const))('E2E-10: %s', (_, c) => {
    expect(stripMp4(c.given)).toEqual(c.client);
  });

  it('E2E-10: says nothing of where or when, and keeps its size and length', () => {
    const { given } = vector('a phone video');
    const out = stripMp4(given)!;
    expect(latin(given)).toContain('106.7009');
    expect(latin(out)).not.toContain('106.7009');
    expect(out.length).toBe(given.length);
    expect(videoInfo(out)).toEqual({ width: 720, height: 1280, durationMs: 4200 });
  });

  it('SEC-26: what the converter on this device writes is cleaned of its times too', async () => {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const pictures = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(pictures);
    output.setMetadataTags({ raw: { '©xyz': '+10.7769+106.7009/' } });
    await output.start();
    const description = new Uint8Array([1, 0x42, 0xc0, 0x1e, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xc0, 0x1e, 1, 0, 4, 0x68, 0xce, 0x3c, 0x80]);
    await pictures.add(new EncodedPacket(new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), 'key', 0, 1), { decoderConfig: { codec: 'avc1.42c01e', codedWidth: 640, codedHeight: 360, description } });
    await output.finalize();
    const out = stripMp4(new Uint8Array(output.target.buffer!))!;
    expect(latin(out)).not.toContain('106.7009');
    // Every header that has times has them as zero.
    for (const box of ['mvhd', 'tkhd', 'mdhd']) {
      const at = latin(out).indexOf(box) + 4;
      const wide = out[at] === 1;
      expect([...out.slice(at + 4, at + 4 + (wide ? 16 : 8))].every((b) => b === 0), box).toBe(true);
    }
    expect(videoInfo(out)).toMatchObject({ width: 640, height: 360 });
  });
});

describe('a video or a file made ready for an encrypted chat', () => {
  it('E2E-10: a video is cleaned, its still picture drawn again small', async () => {
    const out = await prepare(file(vector('a phone video').given, 'biển.mov', 'video/quicktime'), new Blob(['poster']));
    expect(out).toEqual({ kind: 'video', main: vector('a phone video').client, small: webp(400, 1), name: 'biển.mov', width: 720, height: 1280, durationMs: 4200 });
  });

  it.each([
    ['WebM or Matroska', file(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3), 'a.dat')],
    ['AVI', file(bytes('RIFF', 0, 0, 0, 0, 'AVI '), 'a.bin')],
    ['a video by what it says it is', file('xxxxxxxxxxxx', 'a', 'video/x-unknown')],
    ['a video by its name alone', file('xxxxxxxxxxxx', 'a.MKV')],
    ['an MP4 video that cannot be read as one', file(bytes(0, 0, 0, 12, 'ftypisom', 0, 0, 0, 99, 'moov'), 'a.mp4')],
    ['an MP4 it cannot be taken out of', file(cases.find((c) => c.client === null)!.given, 'a.mp4')],
  ])('E2E-10: %s is not sent', async (_, f) => {
    expect(await prepare(f)).toBe('location_stays');
  });

  it.each([
    ['HEIC', bytes(0, 0, 0, 24, 'ftypheic', 0, 0, 0, 0)],
    ['AVIF', bytes(0, 0, 0, 24, 'ftypavif', 0, 0, 0, 0)],
    ['TIFF', bytes('II*', 0, 8, 0, 0, 0)],
  ])('E2E-10: a %s photo, whose data nothing here takes out, is not sent as a plain file', async (_, data) => {
    expect(await prepare(file(data, 'a.pdf'))).toBe('invalid_image');
  });

  // Half of what marks a video or a photo is not one: the file goes as it is.
  it.each([
    ['a sound in the box AVI uses', bytes('RIFF', 0, 0, 0, 0, 'WAVE')], ['AVI’s name in another box', bytes('FORM', 0, 0, 0, 0, 'AVI ')],
    ['the first byte of a WebM', bytes(0x1a, 0x46, 0xdf, 0xa3)], ['the second', bytes(0x1b, 0x45, 0xdf, 0xa3)], ['the third', bytes(0x1a, 0x45, 0xdf, 0xa4)],
    ['words that hold FLV', bytes('xFLV')], ['words that begin as TIFF does', bytes('II*', 1, 8, 0, 0, 0)],
  ])('E2E-77: %s is a file as any other', async (_, data) => {
    expect(await prepare(file(data, 'a.bin'))).toMatchObject({ kind: 'file', main: data });
  });

  it.each([['FLV', bytes('FLV', 1, 5)], ['TIFF the other way round', bytes('MM', 0, '*', 0, 0, 0, 8)]])('E2E-10: %s is not sent', async (_, data) => {
    expect(['location_stays', 'invalid_image']).toContain(await prepare(file(data, 'a.bin')));
  });

  it('E2E-77: a sound that says so is not taken for a video, whatever its name', async () => {
    expect(await prepare(file(bytes('xxxxxxxxxxxx'), 'a.webm', 'audio/webm'))).toMatchObject({ kind: 'file' });
  });

  it('MED-2: a video’s still picture is a JPEG where the browser writes no WebP, and none where it cannot be drawn', async () => {
    const asked: string[] = [];
    const old: Draw = async (_source, _edge, type) => { asked.push(type); return { bytes: bytes('jpg'), type: type === 'image/webp' ? 'image/png' : type, width: 1, height: 1 }; };
    const video = file(vector('a phone video').given, 'a.mp4');
    expect(await prepareMedia(video, new Blob(['p']), limits, old)).toMatchObject({ kind: 'video', small: bytes('jpg') });
    expect(asked).toEqual(['image/webp', 'image/jpeg']);
    const none = await prepareMedia(video, new Blob(['p']), limits, async () => null);
    expect(none).toMatchObject({ kind: 'video' });
    expect(none).not.toHaveProperty('small');
  });

  it('E2E-77: a video and a file at their limits go, and one byte over do not', async () => {
    const video = vector('a phone video').given;
    const at = (videoBytes: number) => prepareMedia(file(video, 'a.mp4'), null, { ...limits, videoBytes }, draw);
    expect([await at(video.length), await at(video.length - 1)]).toMatchObject([{ kind: 'video' }, 'video_too_large']);
    expect([await prepare(file(new Uint8Array(4_000), 'a.bin')), await prepare(file(new Uint8Array(4_001), 'a.bin'))]).toMatchObject([{ kind: 'file' }, 'too_large']);
    // The server may one day take more than the format holds: the format's own ceiling stands.
    const huge = Object.defineProperty(file('x', 'a.bin'), 'size', { value: 256 * 1024 * 1024 + 1 });
    expect(await prepareMedia(huge, null, { ...limits, videoBytes: 1e12, fileBytes: 1e12 }, draw)).toBe('too_large');
  });

  it('E2E-77: anything else is a file as it is, under its cleaned name', async () => {
    const data = bytes('%PDF-1.7 ...');
    expect(await prepare(file(data, '..\u202esổ.pdf'))).toEqual({ kind: 'file', main: data, name: 'sổ.pdf' });
    expect(await prepare(file(bytes('OggS........'), 'a.ogg', 'audio/ogg'))).toMatchObject({ kind: 'file' });
    expect(await prepare(file(vector('sound alone').given, 'a.m4a', 'audio/mp4'))).toMatchObject({ kind: 'file', main: vector('sound alone').given });
  });

  it('E2E-77: within the same limits as elsewhere, and not empty', async () => {
    expect(await prepare(file(new Uint8Array(4_001), 'a.bin'))).toBe('too_large');
    expect(await prepare(file(new Uint8Array(10_001), 'a.bin'))).toBe('too_large');
    expect(await prepareMedia(file(vector('a phone video').given, 'a.mp4'), null, { ...limits, videoBytes: 100 }, draw)).toBe('video_too_large');
    expect(await prepare(file('', 'a.txt'))).toBe('empty_upload');
  });

  it('E2E-10: a video with no still picture, or one too large, goes without', async () => {
    const big = vi.fn(async () => ({ bytes: new Uint8Array(101), type: 'image/webp', width: 1, height: 1 }));
    const out = await prepareMedia(file(vector('a phone video').given, 'a.mp4'), new Blob(['p']), limits, big);
    expect(out).not.toHaveProperty('small');
    expect(out).toMatchObject({ kind: 'video' });
  });
});

describe('what an opened video or file is shown as', () => {
  it.each([
    ['audio/mpeg', bytes('ID3', 3, 0, 0, 0, 0, 0, 0, 0, 0)],
    ['audio/wav', bytes('RIFF', 0, 0, 0, 0, 'WAVE')],
    ['audio/ogg', bytes('OggS', 0, 0, 0, 0, 0, 0, 0, 0)],
    ['audio/flac', bytes('fLaC', 0, 0, 0, 0, 0, 0, 0, 0)],
    ['audio/aac', bytes(0xff, 0xf1, 0x50, 0x80, 0, 0, 0, 0, 0, 0, 0, 0)],
    ['audio/mpeg', bytes(0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0, 0, 0, 0, 0)],
    ['audio/mp4', vector('sound alone').given],
    ['application/octet-stream', bytes('<html><script>')],
    ['application/octet-stream', bytes('<svg xmlns=""/>')],
    ['application/octet-stream', bytes(0xff, 0xfe, 'a', 0, 'b', 0, 'c', 0, 'd', 0, 'e', 0)],
  ])('E2E-5: a file is %s by its first bytes', (type, data) => {
    expect(shownType('file', data)).toBe(type);
  });

  // An MP3 frame's header, one thing wrong at a time: each alone is enough for bytes to save.
  it.each([
    ['a frame that is right', [0xff, 0xfb, 0x90, 0x00], 'audio/mpeg'],
    ['no first byte of the sync', [0xfe, 0xfb, 0x90, 0x00], 'application/octet-stream'],
    ['no rest of the sync', [0xff, 0x7b, 0x90, 0x00], 'application/octet-stream'],
    ['a version that does not exist', [0xff, 0xeb, 0x90, 0x00], 'application/octet-stream'],
    ['a layer that does not exist', [0xff, 0xe1, 0x90, 0x00], 'application/octet-stream'],
    ['layer I, as UTF-16 text begins', [0xff, 0xff, 0x90, 0x00], 'application/octet-stream'],
    ['a bad bitrate', [0xff, 0xfb, 0xf0, 0x00], 'application/octet-stream'],
    ['a rate that does not exist', [0xff, 0xfb, 0x9c, 0x00], 'application/octet-stream'],
  ])('E2E-5: %s', (_, head, type) => { expect(shownType('file', bytes(...head, 0, 0, 0, 0, 0, 0, 0, 0))).toBe(type); });

  it('E2E-5: half of a sound’s name, or a file too short to be one, is bytes to save', () => {
    for (const data of [bytes('RIFF', 0, 0, 0, 0, 'WEBP'), bytes('FORM', 0, 0, 0, 0, 'WAVE'), bytes('ID3', 3, 0, 0, 0, 0, 0, 0, 0), bytes('OggS'), bytes()])
      expect(shownType('file', data)).toBe('application/octet-stream');
  });

  it('E2E-5: a video is an MP4 or only bytes to save', () => {
    expect(shownType('video', vector('a phone video').client)).toBe('video/mp4');
    expect(shownType('video', bytes('<html>........'))).toBe('application/octet-stream');
  });
});

describe('a video or file opened on this device', () => {
  const held = async (plain: Uint8Array<ArrayBuffer>, kind: 'video' | 'file' = 'file') => {
    const blob = await sealBlob(plain);
    const ref = { id: 'a', kind, name: 'a.bin', k: toBase64(blob.key), sha: toBase64(blob.sha), n: plain.length };
    return { sealed: blob.sealed, file: { id: 'a', kind, name: 'a.bin', size: plain.length, width: null, height: null, sealed: ref } satisfies HeldAttachment };
  };
  const made: string[] = [];
  const gone: string[] = [];
  URL.createObjectURL = (blob: Blob) => { made.push(blob.type); return `blob:${made.length}`; };
  URL.revokeObjectURL = (url: string) => { gone.push(url); };

  it('E2E-80: is fetched only when asked for, once, and let go with its message', async () => {
    const { sealed, file: a } = await held(bytes('%PDF-1.7 ....'));
    const fetch = vi.fn(async () => ok(sealed));
    const files = createFiles({ fetch });
    expect(files.url(a, false)).toBe(false);
    expect(files.opened(a)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    const [one, two] = await Promise.all([files.open(a), files.open(a)]);
    expect(one).toEqual(two);
    expect(one).toMatchObject({ type: 'application/octet-stream' });
    expect(fetch).toHaveBeenCalledTimes(1);
    files.keep(new Set());
    expect(gone).toContain((one as { url: string }).url);
    expect(files.opened(a)).toBeUndefined();
  });

  it('E2E-80: one let go while it is on its way is never shown', async () => {
    const { sealed, file: a } = await held(bytes('%PDF-1.7 ....'));
    let arrive: () => void = () => {};
    const files = createFiles({ fetch: () => new Promise((resolve) => { arrive = () => resolve(ok(sealed)); }) });
    const asked = files.open(a);
    files.keep(new Set());
    const before = made.length;
    expect(await asked).toBe(false);
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(made).toHaveLength(before);
  });

  it('E2E-74: one that was altered opens to nothing', async () => {
    const { sealed, file: a } = await held(bytes('%PDF-1.7 ....'), 'video');
    sealed[0]! ^= 1;
    const files = createFiles({ fetch: async () => ok(sealed) });
    expect(await files.open(a)).toBe(false);
    expect(files.opened(a)).toBe(false);
  });
});
