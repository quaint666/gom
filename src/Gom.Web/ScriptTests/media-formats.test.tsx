// A picked picture or video in a format nothing later can take the location out of: what is uploaded, or what the person is told.
import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Output, WebMOutputFormat } from 'mediabunny';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Attachment } from '../Scripts/api.js';
import type { Pixels } from '../Scripts/heic/decode.js';
import { asSent } from '../Scripts/video.js';
import type { canvasDraw } from '../Scripts/e2e/pictures.js';
import { C1, chat, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

const PLACE = '+10.7769+106.7009/';
let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.append(root); });
afterEach(() => { root.remove(); localStorage.clear(); vi.restoreAllMocks(); });

const reads: typeof canvasDraw = async () => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]), type: 'image/jpeg', width: 4, height: 3 });
const cannotRead: typeof canvasDraw = async () => null;

/** A WebM that says in its title, and in its track's name, where it was taken. */
async function recorded(): Promise<File> {
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  const pictures = new EncodedVideoPacketSource('vp8');
  output.addVideoTrack(pictures, { name: PLACE });
  output.setMetadataTags({ title: PLACE, comment: PLACE });
  await output.start();
  await pictures.add(new EncodedPacket(new Uint8Array([0x10, 2, 0, 0x9d, 1, 0x2a, 64, 0, 48, 0]), 'key', 0, 1), { decoderConfig: { codec: 'vp8', codedWidth: 64, codedHeight: 48 } });
  await output.finalize();
  return new File([output.target.buffer!], 'clip.webm', { type: 'video/webm' });
}

const latin = async (file: Blob): Promise<string> => new TextDecoder('latin1').decode(await file.arrayBuffer());

/** Picks a file in the chat, on a device that cannot convert videos and whose pictures `draw` reads. */
async function pick(file: File, draw: typeof canvasDraw = reads, heic: (file: File) => Promise<Pixels | null> = async () => null) {
  const upload = vi.fn(async (_c: string, sent: File) => ok<Attachment>({ id: 'a1', kind: 'file', name: sent.name, size: sent.size, width: null, height: null }));
  const drawn = vi.fn(draw);
  startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], api: { upload }, prepareVideo: vi.fn(async () => null), asSent: (f) => asSent(f, { imageEdge: 1600, imageQuality: 80, imagePixels: 60_000_000, fileBytes: 25 * 1024 * 1024 }, drawn, heic) });
  await flush();
  const input = root.querySelector<HTMLInputElement>('input[name="files"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await vi.waitFor(() => { expect(upload.mock.calls.length > 0 || root.querySelector('[data-tray-item].failed') !== null).toBe(true); });
  return { upload, drawn, sent: () => upload.mock.calls[0]![1], words: () => root.querySelector('[data-tray-item].failed [role="alert"]')?.textContent ?? '' };
}

describe('a picture only this device can clean', () => {
  it.each([['IMG.avif', 'image/avif'], ['IMG.HEIC', 'image/heic'], ['IMG.heif', ''], ['scan.tiff', 'image/tiff']])('MED-27: sends %s as a JPEG', async (name, type) => {
    const p = await pick(new File(['original'], name, { type }));
    expect([p.sent().name, p.sent().type]).toEqual([`${name.split('.')[0]}.jpg`, 'image/jpeg']);
    expect(p.drawn.mock.calls[0]!.slice(1)).toEqual([1600, 'image/jpeg', 0.8]);
  });

  it('MED-27: sends a TIFF as it is where the device cannot read it', async () => {
    const original = new File(['original'], 'scan.tif', { type: 'image/tiff' });
    expect((await pick(original, cannotRead)).sent()).toBe(original);
  });

  it('MED-27: sends a HEIC the browser cannot read as a JPEG of what the decoder made of it', async () => {
    vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const seen: unknown[] = [];
    const onlyPixels: typeof canvasDraw = async (source) => { seen.push(source); return source instanceof Blob ? null : reads(source, 0, 'image/jpeg', 1); };
    const p = await pick(new File(['original'], 'IMG.heic', { type: 'image/heic' }), onlyPixels, async () => ({ width: 1, height: 2, data: new Uint8ClampedArray(8) }));
    expect([p.sent().name, p.sent().type]).toEqual(['IMG.jpg', 'image/jpeg']);
    expect(seen[1]).toMatchObject({ width: 1, height: 2 });
  });

  it.each([['IMG.avif', 'image/avif'], ['IMG.heic', 'image/heic']])('MED-27: refuses %s where nothing here can read it', async (name, type) => {
    const p = await pick(new File(['original'], name, { type }), cannotRead);
    expect(p.upload).not.toHaveBeenCalled();
    expect(p.words()).toContain('Không đọc được ảnh này');
  });
});

describe('a video that is not an MP4, on a device that cannot convert it', () => {
  it('SEC-30: sends a new MP4 that does not say where it was taken', async () => {
    const original = await recorded();
    expect(await latin(original)).toContain(PLACE);
    const p = await pick(original);
    expect([p.sent().name, p.sent().type]).toEqual(['clip.mp4', 'video/mp4']);
    expect((await latin(p.sent())).slice(4, 8)).toBe('ftyp');
    expect(await latin(p.sent())).not.toContain(PLACE);
  });

  it.each([['clip.webm', 'video/webm'], ['old.avi', 'video/x-msvideo']])('SEC-30: refuses %s when it cannot be copied', async (name, type) => {
    const p = await pick(new File(['not a video at all'], name, { type }));
    expect(p.upload).not.toHaveBeenCalled();
    expect(p.words()).toContain('không gỡ được vị trí');
  });

  it('SEC-30: sends an MP4 as it is', async () => {
    const original = new File([Uint8Array.of(0, 0, 0, 16), 'ftypisom', Uint8Array.of(0, 0, 0, 0)], 'clip.mp4', { type: 'video/mp4' });
    expect((await pick(original)).sent()).toBe(original);
  });

  it('MED-3: sends source code that the system calls a video as the file it is', async () => {
    const original = new File(['export const a = 1;'], 'a.ts', { type: 'video/mp2t' });
    expect((await pick(original)).sent()).toBe(original);
  });
});

describe('the converter\'s workers', () => {
  it('MED-29: are started from the file the page names, not from text built on the page', async () => {
    const key = Symbol.for('mediabunny:workerUrl') as unknown as keyof typeof globalThis;
    document.body.dataset['videoWorkerScript'] = '/js/video-worker.0123456789.js';
    vi.resetModules();
    await import('../Scripts/video.js');
    expect(globalThis[key]).toBe('/js/video-worker.0123456789.js');
    delete document.body.dataset['videoWorkerScript'];
  });
});

describe('the picture chooser', () => {
  const accept = async (userAgent: string) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')] });
    await flush();
    return root.querySelector<HTMLInputElement>('input[name="gallery"]')!.accept;
  };

  it('MED-28: does not ask an iPhone for HEIC, so it hands over JPEG', async () => {
    expect(await accept('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)')).toBe('image/jpeg,image/png,image/gif,image/webp,video/*');
  });

  it('MED-28: names the HEIC and video files a Linux file chooser would hide', async () => {
    const offered = (await accept('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/152.0 Safari/537.36')).split(',');
    expect(offered.slice(0, 2)).toEqual(['image/*', 'video/*']);
    expect(offered).toEqual(expect.arrayContaining(['.heic', '.heif', '.mov']));
  });

  it('MED-28: offers every picture elsewhere, the Android app included', async () => {
    expect(await accept('Mozilla/5.0 (Linux; Android 16; wv)')).toBe('image/*,video/*');
  });
});
