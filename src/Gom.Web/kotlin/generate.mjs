// Writes the Kotlin that the Android module `android/shared` compiles: `node kotlin/generate.mjs <sources> <tests>`, run by its Gradle build.
// The generator is TypeScript and reads the pages' modules, so esbuild bundles it first (run `npm ci` before).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const web = fileURLToPath(new URL('..', import.meta.url));
if (process.argv[3] === undefined) throw new Error('say which folders to write to: the sources, then the tests');
const out = { main: path.resolve(process.argv[2]), test: path.resolve(process.argv[3]) };

// Beside the packages, so that the bundle finds them.
const bundle = path.join(web, 'node_modules/.cache/gom-kotlin/index.mjs');
await build({ entryPoints: [path.join(web, 'kotlin/index.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle, logLevel: 'warning' });
const { generated } = await import(pathToFileURL(bundle).href);

const read = (file) => readFile(path.join(web, file), 'utf8');
const sources = { tokens: await read('Styles/00-tokens.css'), vi: await read('Scripts/strings/vi.ts'), en: await read('Scripts/strings/en.ts') };
for (const [kind, files] of Object.entries(generated(sources))) {
  const folder = path.join(out[kind], 'io/github/quaint666/gom/shared');
  await rm(out[kind], { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(folder, name), text);
}
