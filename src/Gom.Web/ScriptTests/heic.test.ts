// The HEIC decoder Gom carries, on a picture made for this test (64×48 red, turned a quarter by the file, with a place in its Exif).
import libheif from 'libheif-js/libheif-wasm/libheif-bundle.mjs';
import { describe, expect, it, vi } from 'vitest';
import { decodeHeic, type Libheif } from '../Scripts/heic/decode.js';

const HEIC = Uint8Array.from(atob('AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAchtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAAB7AABAAAAAAAAAB0AAgAAAAACCQABAAAAAAAAAEgAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAA5waXRtAAAAAAABAAABB2lwcnAAAADmaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAAEAAAAABAAAAMAAAAAEAAAAAAAAAAv////AAAAACAAAAEHBpeGkAAAAAAwgICAAAAAlpcm90AwAAABlpcG1hAAAAAAAAAAEAAQaBAgMFhIYAAAAaaXJlZgAAAAAAAAAOY2RzYwACAAEAAQAAAG1tZGF0AAAAGSgBrxOA9SeBP//gpUf/utZ4fg8Lfnny1PAAAAAGRXhpZgAATU0AKgAAAAgAAgEPAAIAAAAXAAAAJgESAAMAAAABAAYAAAAAAABQTEFDRSsxMC43NzY5KzEwNi43MDA5AAA='), (c) => c.charCodeAt(0));
const real = () => libheif();

describe('the HEIC decoder', () => {
  it('MED-27: gives the pixels of the picture, turned as the file says, and nothing else of the file', async () => {
    const pixels = await decodeHeic(real(), HEIC.slice(), 60_000_000);
    expect(Object.keys(pixels!).sort()).toEqual(['data', 'height', 'width']);
    expect([pixels!.width, pixels!.height, pixels!.data.length]).toEqual([48, 64, 48 * 64 * 4]);
    expect(pixels!.data[0]).toBeGreaterThan(180);
    expect(pixels!.data[1]).toBeLessThan(60);
  });

  it('MED-30: makes no pixel of a picture that says it is larger than the limit', async () => {
    const lib = real();
    const display = vi.fn();
    const huge: Libheif = { HeifDecoder: class { decode() { return [{ get_width: () => 10_000, get_height: () => 6_001, display }]; } } };
    expect(await decodeHeic(huge, HEIC, 60_000_000)).toBeNull();
    expect(display).not.toHaveBeenCalled();
    expect(await decodeHeic(lib, HEIC.slice(), 48 * 64 - 1)).toBeNull();
  });

  it.each([['cut short', HEIC.slice(0, 200)], ['not a picture', new Uint8Array(500).fill(7)], ['empty', new Uint8Array(0)]])('MED-30: refuses a file that is %s', async (_what, bytes) => {
    expect(await decodeHeic(real(), bytes, 60_000_000)).toBeNull();
  });
});
