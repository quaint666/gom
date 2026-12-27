// The page's side of the decoder's worker: when one is started at all, and that it is always ended.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEIC_WAIT_MS, openHeic } from '../Scripts/heic/open.js';

const limits = { fileBytes: 100, imagePixels: 60_000_000 };
const file = (bytes = 3) => new File([new Uint8Array(bytes)], 'IMG.heic', { type: 'image/heic' });

let workers: FakeWorker[];
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: unknown;
  ended = false;
  constructor(readonly address: string) { workers.push(this); }
  postMessage(what: unknown) { this.posted = what; }
  terminate() { this.ended = true; }
}

beforeEach(() => { workers = []; document.body.dataset['heicWorkerScript'] = '/js/heic-worker.0123456789.js'; vi.stubGlobal('Worker', FakeWorker); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); delete document.body.dataset['heicWorkerScript']; });

/** The one worker, once it has been handed the file. */
const started = async (): Promise<FakeWorker> => { await vi.waitFor(() => { expect(workers[0]?.posted).toBeDefined(); }); return workers[0]!; };

describe('opening a HEIC', () => {
  it('MED-30: starts the worker the page names, with the pixel limit, and ends it once it answers', async () => {
    const opening = openHeic(file(), limits);
    const worker = await started();
    expect(worker.address).toBe('/js/heic-worker.0123456789.js');
    expect(worker.posted).toMatchObject({ maxPixels: 60_000_000 });
    const pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
    worker.onmessage!({ data: pixels });
    expect(await opening).toBe(pixels);
    expect(worker.ended).toBe(true);
  });

  it('MED-30: a file of exactly the limit is opened', async () => {
    void openHeic(file(100), limits);
    await started();
  });

  it('MED-30: starts none for a file over the limit', async () => {
    expect(await openHeic(file(101), limits)).toBeNull();
    expect(workers).toHaveLength(0);
  });

  it('MED-30: gives up and ends a worker that fails', async () => {
    const opening = openHeic(file(), limits);
    const worker = await started();
    worker.onerror!();
    expect(await opening).toBeNull();
    expect(worker.ended).toBe(true);
  });

  it('MED-30: gives up and ends a worker that never answers', async () => {
    vi.useFakeTimers();
    const opening = openHeic(file(), limits);
    const worker = await started();
    await vi.advanceTimersByTimeAsync(HEIC_WAIT_MS);
    expect(await opening).toBeNull();
    expect(worker.ended).toBe(true);
  });
});
