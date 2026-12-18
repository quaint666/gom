import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_LOG_BYTES, createLog, rotateLog } from '../src/log.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gom-log-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const at = () => new Date('2026-12-16T10:00:00.000Z');

describe('createLog', () => {
  // no requirement: how the app's log file is kept
  it('writes a line with the time for each event, in a folder it makes', () => {
    const file = join(dir, 'logs', 'gom.log');
    const log = createLog(file, at);
    log.write('started 3.4.0');
    log.write('page ended: oom');
    expect(readFileSync(file, 'utf8')).toBe('2026-12-16T10:00:00.000Z started 3.4.0\n2026-12-16T10:00:00.000Z page ended: oom\n');
  });
  // no requirement: how the app's log file is kept
  it('keeps each event to one line, and cuts a very long one', () => {
    const file = join(dir, 'gom.log');
    createLog(file, at).write(`two\nlines\t${'x'.repeat(2000)}`);
    const text = readFileSync(file, 'utf8');
    expect(text.trimEnd().split('\n')).toHaveLength(1);
    expect(text.length).toBeLessThan(560);
  });
  // no requirement: how the app's log file is kept
  it('moves a big file aside once, keeping one old copy', () => {
    const file = join(dir, 'gom.log');
    writeFileSync(file, 'x'.repeat(MAX_LOG_BYTES + 1));
    createLog(file, at).write('new');
    expect(readFileSync(`${file}.1`, 'utf8')).toHaveLength(MAX_LOG_BYTES + 1);
    expect(readFileSync(file, 'utf8')).toBe('2026-12-16T10:00:00.000Z new\n');
  });
  // no requirement: how the app's log file is kept
  it('rotates while it runs, when the file grows past the limit', () => {
    const file = join(dir, 'gom.log');
    const log = createLog(file, at);
    const big = 'y'.repeat(400);
    for (let i = 0; i < Math.ceil(MAX_LOG_BYTES / 400) + 5; i++) log.write(big);
    expect(existsSync(`${file}.1`)).toBe(true);
    expect(readFileSync(file, 'utf8').length).toBeLessThan(MAX_LOG_BYTES);
  });
  // no requirement: how the app's log file is kept
  it('throws nothing when the file cannot be written', () => {
    writeFileSync(join(dir, 'logs'), 'a file where the folder should be');
    expect(() => createLog(join(dir, 'logs', 'gom.log'), at).write('x')).not.toThrow();
  });
});

describe('rotateLog', () => {
  // no requirement: how the app's log file is kept
  it('leaves a small file and a missing file alone', () => {
    const file = join(dir, 'a.log');
    expect(() => rotateLog(file)).not.toThrow();
    writeFileSync(file, 'small');
    rotateLog(file);
    expect(readFileSync(file, 'utf8')).toBe('small');
    expect(existsSync(`${file}.1`)).toBe(false);
  });
});
