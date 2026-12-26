import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../src/Gom.Web/', import.meta.url));

/** What the server has for a browser that the app does not carry: the worker and its offline page, source maps, fingerprinted copies. */
const LEFT_OUT = [/\.map$/, /\.[0-9a-f]{10}\.(js|css)$/, /^\/sw\.js$/, /^\/offline\.(html|js)$/, /^\/js\/notice\.js$/, /^\/assets\.json$/, /^\/terms-words\.json$/, /^(?!\/licenses\/).*\.txt$/];

/** The version of the terms whose words these pages show, from where the server has it. */
export function termsVersion() {
  const found = /public const string Version = "(\d{4}-\d{2}-\d{2})";/.exec(readFileSync(join(WEB, 'Auth/Terms.cs'), 'utf8'));
  if (found === null) throw new Error('Auth/Terms.cs no longer says the version of the terms as expected');
  return found[1];
}

/** Builds the web pages and copies what a page loads into `out`, with their list (`bundle.json`, read by `intercept.ts`). */
export function buildWeb(out) {
  const run = spawnSync('npm', ['run', 'build', '--', '--release'], { cwd: WEB, stdio: 'inherit' });
  if (run.status !== 0) throw new Error('the web build failed (did `npm ci` run in src/Gom.Web?)');
  const root = join(WEB, 'wwwroot');
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => '/' + relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
    .filter((path) => !LEFT_OUT.some((re) => re.test(path))).sort();
  for (const path of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    cpSync(join(root, path), join(out, path));
  }
  writeFileSync(join(out, 'bundle.json'), JSON.stringify({ terms: termsVersion(), files }));
}
