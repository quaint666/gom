import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.js';
import { readConfig, writeConfig } from '../src/store.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gom-store-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the config file', () => {
  it('is the defaults when there is none yet, or it is damaged', () => {
    const file = join(dir, 'config.json');
    expect(readConfig(file)).toEqual(DEFAULT_CONFIG);
    writeFileSync(file, '{broken');
    expect(readConfig(file)).toEqual(DEFAULT_CONFIG);
  });

  it('is written, in a folder that is made when it is missing, and read back', () => {
    const file = join(dir, 'a', 'b', 'config.json');
    const config = { ...DEFAULT_CONFIG, server: 'https://gom.example.org', level: 'name' as const, closeAsked: true };
    writeConfig(file, config);
    expect(readConfig(file)).toEqual(config);
  });

  it('is readable by this person only, and leaves nothing half-written beside it', () => {
    const file = join(dir, 'config.json');
    writeConfig(file, DEFAULT_CONFIG);
    writeConfig(file, { ...DEFAULT_CONFIG, closeToTray: false });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8')).closeToTray).toBe(false);
  });
});
