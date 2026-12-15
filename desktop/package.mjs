import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildShell } from './build.mjs';

/**
 * The release this build is: the repository's VERSION file, the one number the server, the Android app and this app share
 * (docs/releases.md). The file must hold exactly one release number.
 */
export function releaseNumber() {
  const text = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
  if (!/^\d+\.\d+\.\d+$/.test(text)) throw new Error('VERSION must hold one release number, like 1.2.3');
  return text;
}

/** Builds the shell and packs it into release/ as a deb and an rpm, both carrying the release number. */
export async function packageShell() {
  const version = releaseNumber();
  await buildShell();
  const run = spawnSync('npx', ['electron-builder', '--linux', `-c.extraMetadata.version=${version}`], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error('electron-builder failed');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--print-version') console.log(releaseNumber());
  else await packageShell();
}
