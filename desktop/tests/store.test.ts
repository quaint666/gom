import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.js';
import { readConfig, tryWriteConfig, writeConfig, factsMemory } from '../src/store.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gom-store-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the config file', () => {
  // no requirement: the settings file on disk
  it('is the defaults when there is none yet, or it is damaged', () => {
    const file = join(dir, 'config.json');
    expect(readConfig(file)).toEqual(DEFAULT_CONFIG);
    writeFileSync(file, '{broken');
    expect(readConfig(file)).toEqual(DEFAULT_CONFIG);
  });

  // no requirement: the settings file on disk
  it('is written, in a folder that is made when it is missing, and read back', () => {
    const file = join(dir, 'a', 'b', 'config.json');
    const config = { ...DEFAULT_CONFIG, server: 'https://gom.example.org', level: 'name' as const, closeAsked: true };
    writeConfig(file, config);
    expect(readConfig(file)).toEqual(config);
  });

  it('PLT-13: is readable by this person only, and leaves nothing half-written beside it', () => {
    const file = join(dir, 'config.json');
    writeConfig(file, DEFAULT_CONFIG);
    writeConfig(file, { ...DEFAULT_CONFIG, closeToTray: false });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8')).closeToTray).toBe(false);
  });
});

describe('tryWriteConfig', () => {
  // no requirement: the settings file on disk
  it('writes the file and says so', () => {
    const file = join(dir, 'config.json');
    expect(tryWriteConfig(file, DEFAULT_CONFIG)).toBe(true);
    expect(readConfig(file)).toEqual(DEFAULT_CONFIG);
  });
  // no requirement: the settings file on disk
  it('says false, and throws nothing, when the file cannot be written (a full or read-only disk)', () => {
    const file = join(dir, 'config.json');
    mkdirSync(`${file}.tmp`);   // a folder where the temporary file goes: writing it fails, as a full or read-only disk does
    expect(() => writeConfig(file, DEFAULT_CONFIG)).toThrow();
    expect(tryWriteConfig(file, DEFAULT_CONFIG)).toBe(false);
  });
});

describe('the server’s settings kept for the next start', () => {
  it('PLT-60: are given back for the same server only, in a file its owner alone reads', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gom-facts-')), 'server-facts.json');
    expect(factsMemory(file, 'https://a.example').read()).toBeNull();
    factsMemory(file, 'https://a.example').write({ release: '1' });
    expect(factsMemory(file, 'https://a.example').read()).toEqual({ release: '1' });
    expect(factsMemory(file, 'https://b.example').read()).toBeNull();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    writeFileSync(file, 'half a fi');
    expect(factsMemory(file, 'https://a.example').read()).toBeNull();
  });
});
