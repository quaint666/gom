import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The scripts that build the package source, run with stand-ins for `gh` and `docker`.
const root = mkdtempSync(join(tmpdir(), 'gom-repo-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const repo = new URL('../..', import.meta.url).pathname;

function standIn(bin: string, name: string, script: string): void {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
}

/** The shell of the workflow's step that fetches the releases' packages. */
function fetchStep(): string {
  const lines = readFileSync(join(repo, '.github/workflows/repo.yml'), 'utf8').split('\n');
  const from = lines.indexOf('        run: |', lines.findIndex((l) => l.includes('name: The newest three releases'))) + 1;
  const end = lines.findIndex((l, i) => i > from && l.startsWith('      - '));
  return lines.slice(from, end).map((l) => l.slice(10)).join('\n');
}

/** Releases v3 (the newest), v2 and v1; `broken` is what GitHub fails at. v2 has no packages. */
function fetchReleases(broken: 'nothing' | 'download' | 'view') {
  const dir = mkdtempSync(join(root, 'fetch-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  standIn(bin, 'sha256sum', 'exit 0');
  standIn(bin, 'gh', `
if [ "$2" = list ]; then printf 'v3\\nv2\\nv1\\n'; exit 0; fi
if [ "$2" = view ]; then
  ${broken === 'view' ? '[ "$3" = v3 ] && { echo "HTTP 502" >&2; exit 1; }' : ':'}
  [ "$3" = v2 ] && exit 0
  printf 'SHA256SUMS\\ngom-desktop_1.0.0_amd64.deb\\ngom-desktop-1.0.0.x86_64.rpm\\n'; exit 0
fi
${broken === 'download' ? '[ "$3" = v3 ] && { echo "HTTP 502" >&2; exit 1; }' : ':'}
[ "$3" = v2 ] && { echo "no assets match" >&2; exit 1; }
mkdir -p "$5"
touch "$5/SHA256SUMS" "$5/gom-desktop_$3_amd64.deb" "$5/gom-desktop-$3.x86_64.rpm"`);
  const run = spawnSync('bash', ['-e', '-c', fetchStep()], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` } });
  return { status: run.status, out: run.stdout, has: (tag: string) => existsSync(join(dir, 'packages', `gom-desktop_${tag}_amd64.deb`)) };
}

describe('the packages the source is built from', () => {
  it('PLT-23: takes every release that carries them, and passes over one that does not', () => {
    const run = fetchReleases('nothing');
    expect(run.status).toBe(0);
    expect([run.has('v3'), run.has('v1')]).toEqual([true, true]);
  });

  it('PLT-23: fails, and builds nothing, when GitHub fails on a release that has them', () => {
    expect(fetchReleases('download').status).not.toBe(0);
    expect(fetchReleases('view').status).not.toBe(0);
  });
});

describe('signing', () => {
  // no requirement: where the signing key is within reach of the network
  it('signs the Arch package in a container with no network', () => {
    const dir = mkdtempSync(join(root, 'make-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(dir, 'packages'));
    writeFileSync(join(dir, 'key.asc'), 'key');
    standIn(bin, 'docker', `echo "$*" >> "${join(dir, 'runs')}"`);
    const run = spawnSync('sh', [join(repo, 'desktop/repo/make.sh'), join(dir, 'packages'), join(dir, 'site'), join(dir, 'key.asc'), 'https://example.test'],
      { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` } });
    expect(run.status).toBe(0);
    const signing = readFileSync(join(dir, 'runs'), 'utf8').split('\n').filter((l) => l.includes('/arch-sign.sh'));
    expect(signing).toHaveLength(1);
    expect(signing[0]).toContain('--network none');
  });
});
