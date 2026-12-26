/** The pixels of a HEIC picture: four bytes each, row after row, turned as the file says. Nothing else of the file comes with them. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }

/** As much of libheif-js as is used here; the package ships no types for its bundle. */
export interface Libheif {
  HeifDecoder: new () => {
    decode(bytes: Uint8Array): {
      get_width(): number;
      get_height(): number;
      display(into: Pixels, done: (result: Pixels | null) => void): void;
    }[];
  };
}

/**
 * The first picture of a HEIC file, or null: the decoder could not read it, or it says it is larger than maxPixels, which is asked
 * before a pixel is made. The file is anyone's, so whatever the decoder does with it ends here.
 */
export async function decodeHeic(libheif: Libheif, bytes: Uint8Array, maxPixels: number): Promise<Pixels | null> {
  try {
    const image = new libheif.HeifDecoder().decode(bytes)[0];
    if (image === undefined) return null;
    const width = image.get_width(), height = image.get_height();
    if (!(width > 0 && height > 0 && width * height <= maxPixels)) return null;
    const into: Pixels = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    return await new Promise((resolve) => image.display(into, resolve));
  } catch {
    return null;
  }
}
