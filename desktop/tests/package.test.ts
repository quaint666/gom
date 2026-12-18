import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// package.mjs takes the release from the VERSION file beside its folder. Each test lays out a stand-in repository (VERSION and a copy of
// the script) and asks the script for the number, so the real VERSION file is never touched.
const root = mkdtempSync(join(tmpdir(), 'gom-package-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

function releaseFrom(versionFile: string | null): { status: number | null; out: string; err: string } {
  const repo = mkdtempSync(join(root, 'repo-'));
  mkdirSync(join(repo, 'desktop'));
  const here = new URL('..', import.meta.url).pathname;
  for (const file of ['package.mjs', 'build.mjs']) copyFileSync(join(here, file), join(repo, 'desktop', file));
  if (versionFile !== null) writeFileSync(join(repo, 'VERSION'), versionFile);
  symlinkSync(join(here, 'node_modules'), join(repo, 'desktop', 'node_modules'));   // the copy finds esbuild next to it, as the real one does
  const run = spawnSync('node', [join(repo, 'desktop', 'package.mjs'), '--print-version'], { encoding: 'utf8' });
  return { status: run.status, out: run.stdout.trim(), err: run.stderr };
}

describe('the release number of a package', () => {
  // no requirement: the release build
  it('is the number in VERSION, newline and all', () => {
    expect(releaseFrom('3.4.0\n')).toMatchObject({ status: 0, out: '3.4.0' });
    expect(releaseFrom('10.20.30')).toMatchObject({ status: 0, out: '10.20.30' });
  });

  // no requirement: the release build
  it('refuses anything that is not exactly one release number', () => {
    for (const text of ['', '3.4', '3.4.0.1', 'v3.4.0', '3.4.0-beta', '3.4.0\n3.5.0', 'three']) {
      const result = releaseFrom(text);
      expect(result.status, JSON.stringify(text)).not.toBe(0);
      expect(result.err, JSON.stringify(text)).toContain('VERSION must hold one release number');
    }
  });

  // no requirement: the release build
  it('is not guessed when VERSION is missing', () => {
    expect(releaseFrom(null).status).not.toBe(0);
  });
});
