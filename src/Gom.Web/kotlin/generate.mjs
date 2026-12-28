// Writes the Kotlin that the Android module `android/shared` compiles: `node kotlin/generate.mjs <main|test|res> <folder>`, run by its Gradle build.
// The generator is TypeScript and reads the pages' modules, so esbuild bundles it first (run `npm ci` before).
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const web = fileURLToPath(new URL('..', import.meta.url));
const [kind, folder] = process.argv.slice(2);
if (!['main', 'test', 'res'].includes(kind) || folder === undefined) throw new Error('say which set to write (main, test or res) and to which folder');
const out = path.resolve(folder);

// Beside the packages, so that the bundle finds them.
const bundle = path.join(web, `node_modules/.cache/gom-kotlin/${kind}.mjs`);
await build({ entryPoints: [path.join(web, 'kotlin/index.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle, logLevel: 'warning' });
const { generated } = await import(pathToFileURL(bundle).href);

const read = (file) => readFile(path.join(web, file), 'utf8');
const patterns = Object.fromEntries(await Promise.all((await readdir(path.join(web, 'wwwroot/patterns')))
  .map(async (name) => [path.basename(name, '.svg'), await read(`wwwroot/patterns/${name}`)])));
const sources = { tokens: await read('Styles/00-tokens.css'), vi: await read('Scripts/strings/vi.ts'), en: await read('Scripts/strings/en.ts'), app: await read('Scripts/strings/app.ts'),
  groups: await read('Scripts/strings/groups.ts'), reports: await read('Scripts/strings/reports.ts'), patterns };
// Kotlin goes under its package; a resource's name says its own folder.
const target = kind === 'res' ? out : path.join(out, 'io/github/quaint666/gom/shared');
await rm(out, { recursive: true, force: true });
for (const [name, text] of Object.entries(generated(sources)[kind])) {
  await mkdir(path.dirname(path.join(target, name)), { recursive: true });
  await writeFile(path.join(target, name), text);
}
