import { spawnSync } from 'node:child_process';

/** The shell in dist/, without the web pages: the tests that start the app bring their own. */
export default function setup(): void {
  const built = spawnSync('node', ['build.mjs', '--no-web'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  if (built.status !== 0) throw new Error(`the build failed: ${built.stderr}`);
}
