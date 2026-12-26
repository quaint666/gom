/**
 * heic-worker.js: decodes one HEIC picture, away from the page. It is the only script allowed to run WebAssembly (SecurityHeaders.cs),
 * and it is ended after its one picture, its memory with it. It holds libheif-js (LGPL-3.0, wwwroot/licenses/libheif.txt).
 */
import libheif from 'libheif-js/libheif-wasm/libheif-bundle.mjs';
import { decodeHeic } from './decode.js';

self.onmessage = async ({ data }: MessageEvent<{ bytes: Uint8Array; maxPixels: number }>) => {
  const pixels = await decodeHeic(libheif(), data.bytes, data.maxPixels);
  (self as unknown as Worker).postMessage(pixels, pixels === null ? [] : [pixels.data.buffer]);
};
