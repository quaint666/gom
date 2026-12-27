import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldAttachment } from '../Scripts/api.js';
import { sealBlob } from '../Scripts/e2e/blob.js';
import { createFiles, type FilesDeps } from '../Scripts/e2e/files.js';
import { pictureInfo } from '../Scripts/e2e/pictureinfo.js';
import { canvasDraw, preparePicture, type Draw, type PictureLimits } from '../Scripts/e2e/pictures.js';
import { stripMoving } from '../Scripts/e2e/strip.js';
import { toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { flush, ok } from './helpers.js';
import { gif, jpeg, png, webp } from './picture-fixtures.js';

const limits: PictureLimits = { imageBytes: 1000, animatedBytes: 500, imagePixels: 1_000_000, animatedFrames: 3, animatedPixels: 2_000_000, imageEdge: 1600, thumbEdge: 400, imageQuality: 80, thumbQuality: 70 };
const file = (bytes: Bytes, name = 'biển.png') => new File([bytes], name);
/** A canvas that writes what it is asked for, or PNG where it cannot write WebP. */
const canvas = (webpToo = true) => vi.fn<Draw>(async (_source, edge, type) => {
  const written = type === 'image/webp' && !webpToo ? 'image/png' : type;
  const side = Math.min(edge, 40);
  return { bytes: written === 'image/webp' ? webp(side, side) : written === 'image/jpeg' ? jpeg(side, side) : png(side, side), type: written, width: side, height: side };
});

describe('what a picture’s headers say', () => {
  // no requirement: the reading that the pixel and frame limits rest on
  it('is its format, size and frames', () => {
    expect(pictureInfo(png(3, 4))).toEqual({ type: 'image/png', width: 3, height: 4, frames: 1 });
    expect(pictureInfo(jpeg(640, 480))).toEqual({ type: 'image/jpeg', width: 640, height: 480, frames: 1 });
    expect(pictureInfo(gif(5, 6, 3))).toEqual({ type: 'image/gif', width: 5, height: 6, frames: 3 });
    expect(pictureInfo(webp(700, 800, [...'ANMF'].map((c) => c.charCodeAt(0)).concat(0, 0, 0, 0)))).toEqual({ type: 'image/webp', width: 700, height: 800, frames: 1 });
    for (const not of [new Uint8Array(20), png(0, 4), jpeg(640, 480).slice(0, 10), gif(5, 6, 0)]) expect(pictureInfo(not)).toBeNull();
  });
});

/** The headers the web and the Android app must read alike. */
const headers = JSON.parse(readFileSync('../../tests/vectors/picture-headers.json', 'utf8')) as { cases: { says: string; given: string; read: object | null }[] };

describe('what a picture’s headers say, as the shared vectors have it', () => {
  it.each(headers.cases.map((c) => [c.says, c] as const))('E2E-10: %s', (_, { given, read }) => {
    expect(pictureInfo(Uint8Array.from(given.match(/../g) ?? [], (h) => parseInt(h, 16)))).toEqual(read);
  });
});

describe('a picture made ready for an encrypted chat', () => {
  it('MED-2: a still one is drawn again as WebP with a small version, and named .webp', async () => {
    const draw = canvas();
    const out = await preparePicture(file(png(3000, 200)), limits, draw);
    expect(out).toEqual({ main: webp(40, 40), small: webp(40, 40), width: 40, height: 40, name: 'biển.webp' });
    expect(draw.mock.calls.map(([, edge, type, quality]) => [edge, type, quality])).toEqual([[1600, 'image/webp', 0.8], [400, 'image/webp', 0.7]]);
  });

  it('MED-2: where WebP cannot be written it is a JPEG, and named .jpg', async () => {
    const out = await preparePicture(file(png(3, 3)), limits, canvas(false));
    expect(out).toMatchObject({ main: jpeg(40, 40), small: jpeg(40, 40), name: 'biển.jpg' });
  });

  it('E2E-10: what is not a picture by its first bytes, whatever its name, is not sent', async () => {
    const draw = canvas();
    expect(await preparePicture(file(new TextEncoder().encode('%PDF-1.7 ...............'), 'a.png'), limits, draw)).toBe('invalid_image');
    expect(draw).not.toHaveBeenCalled();
  });

  it('E2E-10: one that cannot be drawn again, so nothing is known to be gone from it, is not sent', async () => {
    expect(await preparePicture(file(png(3, 3)), limits, async () => null)).toBe('invalid_image');
  });

  it('MED-2: one too large in bytes or pixels is refused before it is decoded', async () => {
    const draw = canvas();
    expect(await preparePicture(file(new Uint8Array([...png(3, 3), ...new Uint8Array(1000)])), limits, draw)).toBe('too_large');
    expect(await preparePicture(file(png(1001, 1000)), limits, draw)).toBe('image_dimensions');
    expect(draw).not.toHaveBeenCalled();
  });

  it('E2E-10: a moving one keeps its frames and loses what is beside them', async () => {
    const out = await preparePicture(file(gif(8, 9, 2), 'vui.gif'), limits, canvas());
    if (typeof out === 'string') throw new Error(out);
    expect(out).toMatchObject({ anim: true, width: 8, height: 9, name: 'vui.gif', small: webp(40, 40) });
    expect(new TextDecoder().decode(out.main)).not.toContain('Hanoi');
    expect(pictureInfo(out.main)!.frames).toBe(2);
  });

  it('MED-8: a moving one over its size, frames or pixels of all frames is refused', async () => {
    const draw = canvas();
    expect(await preparePicture(file(gif(8, 9, 40), 'a.gif'), limits, draw)).toBe('animated_too_large');
    expect(await preparePicture(file(gif(8, 9, 4), 'a.gif'), limits, draw)).toBe('image_dimensions');
    expect(await preparePicture(file(gif(1000, 1000, 3), 'a.gif'), limits, draw)).toBe('image_dimensions');
    expect(draw).not.toHaveBeenCalled();
  });

  it('E2E-10: a moving one whose parts cannot be walked is not sent', async () => {
    const broken = new Uint8Array([...gif(8, 9, 2).slice(0, -1), 0x99, 0x3b]);
    expect(await preparePicture(file(broken, 'a.gif'), limits, canvas())).toBe('invalid_image');
  });
});

describe('a picture at the limits', () => {
  const sized = (bytes: Bytes, size: number) => new File([bytes, new Uint8Array(size - bytes.length)], 'a.png');
  const edge = { ...limits, imageBytes: 200, animatedBytes: 100, imagePixels: 100, animatedFrames: 3, animatedPixels: 250 };
  it.each<[string, File, string | null]>([
    ['bytes, at', sized(png(1, 1), 200), null], ['bytes, one over', sized(png(1, 1), 201), 'too_large'],
    ['pixels, at', file(png(10, 10)), null], ['pixels, one over', file(png(101, 1)), 'image_dimensions'],
    ['a moving one’s bytes, at', sized(gif(1, 1, 2), 100), null], ['a moving one’s bytes, one over', sized(gif(1, 1, 2), 101), 'animated_too_large'],
    ['a still GIF past them', sized(gif(1, 1, 1), 101), null],
    ['frames, at', file(gif(1, 1, 3)), null], ['frames, one over', file(gif(1, 1, 4)), 'image_dimensions'],
    ['pixels of all frames, at', file(gif(25, 4, 2)), null], ['pixels of all frames, over', file(gif(12, 7, 3)), 'image_dimensions'],
  ])('MED-2, MED-8: %s', async (_, given, refused) => {
    const out = await preparePicture(given, { ...edge, ...(_ === 'pixels of all frames, at' ? { animatedPixels: 200 } : {}) }, canvas());
    if (refused === null) expect(out).toHaveProperty('main'); else expect(out).toBe(refused);
  });

  it('E2E-10: a still WebP is drawn again as any still picture is, not sent as it was', async () => {
    const draw = canvas();
    const out = await preparePicture(file(webp(9, 9)), limits, draw);
    expect(out).not.toHaveProperty('anim');
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('MED-2: one that cannot be drawn is not sent, still or moving', async () => {
    expect(await preparePicture(file(png(3, 3)), limits, async () => null)).toBe('invalid_image');
    expect(await preparePicture(file(gif(3, 3, 2)), limits, async () => null)).toBe('invalid_image');
  });
});

describe('drawing a picture again', () => {
  /** A browser that opens a picture of this size, and what is then painted. */
  function browser(width: number, height: number, written: Blob | null = new Blob(['drawn'], { type: 'image/webp' })) {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close })));
    const painted: unknown[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      fillRect: (...at: unknown[]) => painted.push(['fill', ...at]), drawImage: (_: unknown, ...at: unknown[]) => painted.push(['picture', ...at]),
    }) as never);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((then) => then(written));
    return { close, painted, toBlob };
  }

  it.each([
    [[3000, 200], [1600, 107]], [[200, 3000], [107, 1600]], [[1600, 1600], [1600, 1600]], [[1601, 1], [1600, 1]], [[40, 30], [40, 30]], [[16000, 1], [1600, 1]],
  ])('MED-2: %j becomes %j: no larger than the edge, never made larger, never nothing', async ([w, h], [width, height]) => {
    const { painted, close, toBlob } = browser(w!, h!);
    expect(await canvasDraw(new Blob(), 1600, 'image/webp', 0.8)).toMatchObject({ type: 'image/webp', width, height });
    expect(painted).toEqual([['picture', 0, 0, width, height]]);
    expect(toBlob.mock.calls[0]!.slice(1)).toEqual(['image/webp', 0.8]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('MED-2: white stands behind a JPEG, which has no see-through', async () => {
    const { painted } = browser(4, 3);
    await canvasDraw(new Blob(), 1600, 'image/jpeg', 0.7);
    expect(painted).toEqual([['fill', 0, 0, 4, 3], ['picture', 0, 0, 4, 3]]);
  });

  it('MED-2: gives nothing for a picture the browser cannot open or write', async () => {
    browser(4, 3, null);
    expect(await canvasDraw(new Blob(), 1600, 'image/webp', 0.8)).toBeNull();
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('not a picture'); });
    expect(await canvasDraw(new Blob(), 1600, 'image/webp', 0.8)).toBeNull();
  });
});

/** The bytes the web, the Android app and the server must all take the same parts out of. */
const vectors = JSON.parse(readFileSync('../../tests/vectors/moving-pictures.json', 'utf8')) as { cases: { says: string; given: string; kept: string | null }[] };
const bytes = (base64: string): Bytes => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

describe('taking out what is beside a moving picture’s frames', () => {
  for (const { says, given, kept } of vectors.cases) {
    it(`SEC-5: keeps only what draws it: ${says}`, () => {
      const out = stripMoving(bytes(given));
      expect(out === null ? null : toBase64(out)).toBe(kept);
    });
  }
});

describe('the opened pictures of a chat', () => {
  const made: Blob[] = [];
  const revoked: string[] = [];
  beforeEach(() => {
    made.length = revoked.length = 0;
    URL.createObjectURL = (blob: Blob) => `blob:${made.push(blob)}`;
    URL.revokeObjectURL = (url: string) => { revoked.push(url); };
  });

  /** A sealed upload as the server holds it, and the attachment a message names it by. */
  async function uploaded(plain: Bytes, id = 'a'): Promise<{ sealed: Bytes; attachment: HeldAttachment }> {
    const out = await sealBlob(plain);
    const part = { k: toBase64(out.key), sha: toBase64(out.sha), n: plain.length };
    return { sealed: out.sealed, attachment: { id, kind: 'image', name: 'a.webp', size: plain.length, width: 4, height: 4, sealed: { id, kind: 'image', name: 'a.webp', ...part, t: part } } };
  }
  const files = (fetch: FilesDeps['fetch'], wait?: FilesDeps['wait']) => {
    const changed = vi.fn();
    const cache = createFiles({ fetch, ...(wait ? { wait } : {}) });
    cache.listen(changed);
    return { cache, changed };
  };
  const came = async (changed: ReturnType<typeof vi.fn>, times = 1) => { await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(times)); };

  it('E2E-5: shows an opened picture by an address of its own, with the type its first bytes show', async () => {
    const { sealed, attachment } = await uploaded(jpeg(4, 4));
    const fetch = vi.fn(async () => ok(sealed));
    const { cache, changed } = files(fetch);
    expect(cache.url(attachment, false)).toBeNull();
    await came(changed);
    expect(cache.url(attachment, false)).toBe('blob:1');
    expect(made[0]!.type).toBe('image/jpeg');
    expect(fetch).toHaveBeenCalledTimes(1);
    cache.url(attachment, true);
    await came(changed, 2);
    expect(fetch).toHaveBeenLastCalledWith('a', true);
  });

  it('E2E-74: shows nothing of one that was altered on the way', async () => {
    const { sealed, attachment } = await uploaded(webp(4, 4));
    sealed[0]! ^= 1;
    const { cache, changed } = files(async () => ok(sealed));
    cache.url(attachment, false);
    await came(changed);
    expect(cache.url(attachment, false)).toBe(false);
    expect(made).toEqual([]);
  });

  it.each([
    ['not a picture', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a PNG, which no client sends', png(4, 4)],
  ])('E2E-5: shows nothing that is %s', async (_, plain) => {
    const { sealed, attachment } = await uploaded(plain);
    const { cache, changed } = files(async () => ok(sealed));
    cache.url(attachment, false);
    await came(changed);
    expect(cache.url(attachment, false)).toBe(false);
    expect(made).toEqual([]);
  });

  it.each([
    ['pixels', webp(10_000, 6_001)],
    ['frames', gif(2, 2, 1001)],
    ['pixels over all its frames', gif(5_000, 5_000, 7)],
  ])('E2E-10: refuses to show one over the limit of %s', async (_, plain) => {
    const { sealed, attachment } = await uploaded(plain);
    const { cache, changed } = files(async () => ok(sealed));
    cache.url(attachment, false);
    await came(changed);
    expect(cache.url(attachment, false)).toBe(false);
    expect(made).toEqual([]);
  });

  it('E2E-80: lets go of one no message holds any more, and keeps the others', async () => {
    const one = await uploaded(webp(4, 4), 'a'), two = await uploaded(webp(4, 4), 'b');
    const { cache, changed } = files(async (id) => ok(id === 'a' ? one.sealed : two.sealed));
    cache.url(one.attachment, false);
    cache.url(two.attachment, false);
    await came(changed, 2);
    const kept = cache.url(two.attachment, false);
    const let_go = cache.url(one.attachment, false);
    cache.keep(new Set(['b']));
    expect(revoked).toEqual([let_go]);
    expect(cache.url(two.attachment, false)).toBe(kept);
  });

  it('E2E-80: one let go while it was on its way gets no address', async () => {
    const { sealed, attachment } = await uploaded(webp(4, 4));
    const { cache, changed } = files(async () => ok(sealed));
    cache.url(attachment, false);
    cache.keep(new Set());
    for (let i = 0; i < 5; i++) await flush();
    expect(made).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
  });

  // no requirement: that a lost connection does not mark a picture as broken
  it('tries one the network lost again, later each time', async () => {
    const { sealed, attachment } = await uploaded(webp(4, 4));
    let tries = 0;
    const waits: number[] = [], runs: (() => void)[] = [];
    const { cache, changed } = files(async () => (++tries < 3 ? { ok: false as const, status: 0, error: 'network' as const } : ok(sealed)), (run, ms) => { waits.push(ms); runs.push(run); });
    cache.url(attachment, false);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    runs[0]!();
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    runs[1]!();
    await came(changed);
    expect(waits).toEqual([5000, 10_000]);
    expect(cache.url(attachment, false)).toBe('blob:1');
  });
});
