// Joins the stylesheet's parts (Styles/*.css, in name order) into wwwroot/css/gom.css, bundles the TypeScript (wwwroot/js/main.js)
// and then makes a fingerprinted copy of each file a page loads, named after its
// content (main.<hash>.js), with a list of them in wwwroot/assets.json. The server writes those names into the pages, so a file
// can be kept by the browser for a year and a changed file is simply a new name. The plain names stay, for anything that still
// asks for them (the offline page, a page already open).
//
//   node build.mjs           the bundle, minified, and the copies
//   node build.mjs --watch   rebuilds the bundle and the stylesheet on every change, with no copies (and removes the list, so pages use plain names)
import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, context, transform } from 'esbuild';

// video.js (the video converter, and what redraws an AVIF, HEIC or TIFF) is its own file: a page loads it only when one is picked,
// and video-worker.js (Mediabunny's workers, served from Gom so that the content policy need not allow blob:) only for a video that needs one, and
// heic-worker.js (the HEIC decoder, about 2 MB) only for a HEIC the browser cannot read itself. keys.js (encryption's keys, with the
// signing library) is loaded only where encryption is switched on, and so is e2e.js (encrypted chats, with the MLS library); link.js (linking a device by QR code, with the sealing and QR
// libraries) only when a code is to be shown or scanned. legal.js
// (reporting and the like) only when one of its screens is. notice.js is the service worker's own (encrypted notifications).
const SHEET = 'wwwroot/css/gom.css';
const FILES = ['wwwroot/js/main.js', 'wwwroot/js/video.js', 'wwwroot/js/video-worker.js', 'wwwroot/js/heic-worker.js', 'wwwroot/js/keys.js', 'wwwroot/js/link.js', 'wwwroot/js/legal.js', 'wwwroot/js/e2e.js', SHEET, 'wwwroot/theme-init.js'];
/** The stylesheet's parts: each starts with a number, so the name order is the cascade order. */
const STYLES = 'Styles';
const LIST = 'wwwroot/assets.json';
/** The terms gate's words, which the server gives to a client without a page (ClientFacts.cs). */
const TERMS_WORDS = 'wwwroot/terms-words.json';
const PAGE_WORDS = 'wwwroot/page-words.json';
/** The same length as the server checks for (Assets.cs). */
const HASH_LENGTH = 10;
/** The most the page script may weigh compressed. Over it the build fails: see what grew, and raise it only on purpose. */
const MAX_MAIN_GZIP_BYTES = 210_000;

/** Writes the stylesheet: the parts one after the other; minified for the image (`--release`), for the oldest browsers Gom supports. */
async function sheet(minify) {
  const parts = (await readdir(STYLES)).filter((f) => f.endsWith('.css')).sort();
  await mkdir(path.dirname(SHEET), { recursive: true });
  const joined = (await Promise.all(parts.map((f) => readFile(path.join(STYLES, f), 'utf8')))).join('');
  await writeFile(SHEET, minify ? (await transform(joined, { loader: 'css', minify: true, target: ['chrome123', 'firefox125', 'safari17.5'] })).code : joined);
}

/** Writes words a client without a page is given, run from the same TypeScript the pages show them from. */
async function wordsFile(source, file) {
  const { outputFiles } = await build({ entryPoints: [source], bundle: true, format: 'esm', write: false,
    define: { localStorage: 'undefined' },   // there is none here: the page's language is asked for and not found
  });
  const { default: words } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
  await writeFile(file, JSON.stringify(words, null, 2) + '\n');
}
const allWords = () => Promise.all([wordsFile('Scripts/legal/gatewords.ts', TERMS_WORDS), wordsFile('Scripts/legal/pagedata.ts', PAGE_WORDS)]);

const bundle = (watching) => ({
  entryPoints: { main: watching ? 'Scripts/dev.ts' : 'Scripts/main.ts', video: 'Scripts/video.ts', keys: 'Scripts/keys/index.ts', e2e: 'Scripts/e2e/page.ts', link: 'Scripts/link/index.ts', legal: 'Scripts/legal/index.ts' }, bundle: true, format: 'esm', target: 'es2022', jsx: 'automatic', jsxImportSource: 'preact', sourcemap: watching, minify: !watching,
  outdir: 'wwwroot/js',
});

/** Mediabunny's own worker file, as it comes. */
const videoWorker = () => copyFile('node_modules/mediabunny/dist/bundles/mediabunny.worker.js', 'wwwroot/js/video-worker.js');

/** The HEIC decoder's worker: a script of its own, with its licence beside it (LGPL-3.0: it can be replaced by another build). */
const heic = (watching) => ({ ...bundle(watching), entryPoints: { 'heic-worker': 'Scripts/heic/worker.ts' }, format: 'iife',
  banner: { js: '/*! libheif-js (libheif, libde265), LGPL-3.0. Licence and source: /licenses/libheif.txt */' },
});

/** The licence of what heic-worker.js holds, from the package it was built from. */
async function heicLicence() {
  const { version } = JSON.parse(await readFile('node_modules/libheif-js/package.json', 'utf8'));
  await mkdir('wwwroot/licenses', { recursive: true });
  await writeFile('wwwroot/licenses/libheif.txt', [
    `Gom's HEIC decoder (/js/heic-worker.js) is libheif-js ${version}, an unchanged WebAssembly build of libheif and libde265 (LGPL-3.0).`,
    `Source: https://github.com/catdad-experiments/libheif-js/tree/v${version} , https://github.com/strukturag/libheif and https://github.com/strukturag/libde265 .`,
    "It is a file of its own: build Gom with another libheif-js in its place (src/Gom.Web/package.json, then `npm run build`) to use your own.",
    '', await readFile('node_modules/libheif-js/libheif-wasm/LICENSE', 'utf8'),
  ].join('\n'));
}

/** notice.js, which the service worker loads by that plain name: a script of its own scope, not a module. */
const notice = (watching) => ({ ...bundle(watching), entryPoints: { notice: 'Scripts/e2e/notice-worker.ts' }, format: 'iife' });

if (process.argv.includes('--watch')) {
  await rm(LIST, { force: true });
  await sheet(false);
  await allWords();
  watch(STYLES, () => void sheet(false));
  const watcher = await context(bundle(true));
  await watcher.watch();
  await (await context(notice(true))).watch();
  await (await context(heic(true))).watch();
  await heicLicence();
  await videoWorker();
} else {
  await sheet(process.argv.includes('--release'));
  await allWords();
  await build(bundle(false));
  await build(notice(false));
  await build(heic(false));
  await heicLicence();
  await videoWorker();
  // Preact's checks are for the watch build and the tests only: they are large, and slow every draw.
  if ((await readFile('wwwroot/js/main.js', 'utf8')).includes('Improper nesting of table')) throw new Error("wwwroot/js/main.js has preact/debug in it: only Scripts/dev.ts may import it.");
  const weight = gzipSync(await readFile('wwwroot/js/main.js')).length;
  if (weight > MAX_MAIN_GZIP_BYTES) throw new Error(`wwwroot/js/main.js is ${weight} bytes compressed, over the limit of ${MAX_MAIN_GZIP_BYTES} (build.mjs).`);
  const list = {};
  for (const file of FILES) {
    const hash = createHash('sha256').update(await readFile(file)).digest('hex').slice(0, HASH_LENGTH);
    const { dir, name, ext } = path.parse(file);
    const copy = path.join(dir, `${name}.${hash}${ext}`);
    // Copies of an older version are of no use.
    const old = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[0-9a-f]{${HASH_LENGTH}}${ext.replace('.', '\\.')}$`);
    for (const entry of await readdir(dir)) if (old.test(entry) && entry !== path.basename(copy)) await rm(path.join(dir, entry));
    await copyFile(file, copy);
    list['/' + file.replace(/^wwwroot\//, '')] = '/' + copy.replace(/^wwwroot\//, '');
  }
  await writeFile(LIST, JSON.stringify(list, null, 2) + '\n');
}
