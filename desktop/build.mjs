import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

/**
 * Bundles the shell into dist/: the main process as one ES module, and the three preload scripts as CommonJS (a sandboxed window
 * takes a preload only in that form). Electron itself is not bundled. The page and picker files that are not code are copied.
 * With `web`, the pages the app carries are built and put in dist/web (`web.mjs`); the tests bring their own.
 */
export async function buildShell({ web = true } = {}) {
  rmSync('dist', { recursive: true, force: true });   // a file the build no longer makes must not linger and hide that it is missing
  mkdirSync('dist', { recursive: true });
  const common = { bundle: true, platform: 'node', target: 'node24', external: ['electron'], logLevel: 'warning' };
  await build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.js', format: 'esm' });
  for (const name of ['preload', 'preload-setup', 'preload-picker']) await build({ ...common, entryPoints: [`src/${name}.ts`], outfile: `dist/${name}.cjs`, format: 'cjs' });
  for (const page of ['setup', 'picker']) cpSync(`src/${page}.html`, `dist/${page}.html`);
  cpSync('assets', 'dist/assets', { recursive: true });
  // Imported only here: it reads the web project, which a test of this file in a folder of its own does not have.
  if (web) (await import('./web.mjs')).buildWeb('dist/web');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await buildShell({ web: !process.argv.includes('--no-web') });
