import type { Pixels } from './decode.js';

/** How long one picture may take to decode before its worker is ended. */
export const HEIC_WAIT_MS = 60_000;

export interface HeicLimits { fileBytes: number; imagePixels: number }

/**
 * A HEIC file's pixels, from a worker fetched only now (`data-heic-worker-script`); null when the file is over the limits, the worker
 * cannot run or the decoder fails or takes too long.
 */
export async function openHeic(file: File, limits: HeicLimits): Promise<Pixels | null> {
  const address = document.body.dataset['heicWorkerScript'];
  if (!address || file.size > limits.fileBytes) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let worker: Worker;
  try { worker = new Worker(address); } catch { return null; }
  return new Promise((resolve) => {
    const done = (pixels: Pixels | null) => { clearTimeout(late); worker.terminate(); resolve(pixels); };
    const late = setTimeout(() => done(null), HEIC_WAIT_MS);
    worker.onmessage = ({ data }: MessageEvent<Pixels | null>) => done(data);
    worker.onerror = () => done(null);
    worker.postMessage({ bytes, maxPixels: limits.imagePixels }, [bytes.buffer]);
  });
}
