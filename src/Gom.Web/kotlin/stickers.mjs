// Gom's own stickers as the Android app carries them: the pages' SVG files drawn as WebP, so that the app needs no SVG library.
// `node kotlin/stickers.mjs <folder>`, run by the Gradle build of android/core (run `npm ci` before). Nothing written is committed.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/** The longer side: a sticker in a message (120 dp) on the densest phones. */
const EDGE = 384;
const QUALITY = 80;
const pictures = fileURLToPath(new URL('../wwwroot/stickers', import.meta.url));

const folder = process.argv[2];
if (folder === undefined) throw new Error('say which folder to write to');
const out = path.join(path.resolve(folder), 'stickers');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const all = await readdir(pictures);
for (const licence of all.filter((name) => name.startsWith('LICENSE'))) await copyFile(path.join(pictures, licence), path.join(out, licence));
await writeFile(path.join(out, 'NOTICE.txt'), `The pictures here were changed: drawn from their SVG files as WebP, ${EDGE} pixels on the longer side.\n`);

const names = all.filter((name) => name.endsWith('.svg'));
let next = 0;
async function draw() {
  while (next < names.length) {
    const name = names[next++];
    const svg = await readFile(path.join(pictures, name));
    // An SVG is drawn at the density asked for: 72 is its own size.
    const { width, height } = await sharp(svg).metadata();
    await sharp(svg, { density: (72 * EDGE) / Math.max(width, height) }).webp({ quality: QUALITY })
      .toFile(path.join(out, name.replace(/\.svg$/, '.webp')));
  }
}
await Promise.all(Array.from({ length: availableParallelism() }, draw));
