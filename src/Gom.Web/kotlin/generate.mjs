// Writes the Kotlin that the Android module `android/shared` compiles: `node kotlin/generate.mjs <folder>`, run by its Gradle build.
// The generator is TypeScript and reads the pages' modules, so esbuild bundles it first (run `npm ci` before).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const web = fileURLToPath(new URL('..', import.meta.url));
if (process.argv[2] === undefined) throw new Error('say which folder to write to');
const out = path.resolve(process.argv[2]);

// Beside the packages, so that the bundle finds them.
const bundle = path.join(web, 'node_modules/.cache/gom-kotlin/index.mjs');
await build({ entryPoints: [path.join(web, 'kotlin/index.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle, logLevel: 'warning' });
const { generated } = await import(pathToFileURL(bundle).href);

const sources = { tokens: await readFile(path.join(web, 'Styles/00-tokens.css'), 'utf8') };
const folder = path.join(out, 'io/github/quaint666/gom/shared');
await rm(out, { recursive: true, force: true });
await mkdir(folder, { recursive: true });
for (const [name, text] of Object.entries(generated(sources))) await writeFile(path.join(folder, name), text);
