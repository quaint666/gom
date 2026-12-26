import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, allowedOrigins, parseConfig, serializeConfig, withEnvironment } from '../src/config.js';

describe('the config\'s defaults', () => {
  it('PLT-12, PLT-19: write out their values: no server until asked, notifications on at the words, closing keeps it in the tray, not yet asked', () => {
    expect(DEFAULT_CONFIG).toEqual({ server: null, notifications: true, level: 'words', closeToTray: true, startAtLogin: false, closeAsked: false });
  });
});

describe('parseConfig', () => {
  // no requirement: a damaged or hand-edited settings file
  it('is the defaults when there is no file, or it is damaged or not an object', () => {
    for (const text of [null, '', '{not json', '[]', '"x"', 'null', '42']) expect(parseConfig(text)).toEqual(DEFAULT_CONFIG);
  });

  // no requirement: a damaged or hand-edited settings file
  it('keeps what a file holds, once it is valid', () => {
    const text = JSON.stringify({ server: 'https://gom.example.org', notifications: false, level: 'name', closeToTray: false, startAtLogin: true, closeAsked: true });
    expect(parseConfig(text)).toEqual({ server: 'https://gom.example.org', notifications: false, level: 'name', closeToTray: false, startAtLogin: true, closeAsked: true });
  });

  // no requirement: a damaged or hand-edited settings file
  it('takes the default for each part that is not usable, and keeps the rest', () => {
    const text = JSON.stringify({ server: 'ftp://nope', alsoAllow: 'x', notifications: 'yes', level: 'loud', closeToTray: 1, startAtLogin: 'yes', closeAsked: true });
    expect(parseConfig(text)).toEqual({ ...DEFAULT_CONFIG, closeAsked: true });
  });

  it('PLT-11: accepts only an address a person could have typed, reduced to its origin', () => {
    expect(parseConfig(JSON.stringify({ server: 'gom.example.org/c/1' })).server).toBe('https://gom.example.org');
    for (const server of ['http://insecure.example.org', 7, 'javascript://x']) expect(parseConfig(JSON.stringify({ server })).server).toBeNull();
  });
});

describe('serializeConfig', () => {
  // no requirement: a damaged or hand-edited settings file
  it('writes what parseConfig reads back', () => {
    const c = { ...DEFAULT_CONFIG, server: 'https://gom.example.org', level: 'nothing' as const };
    expect(parseConfig(serializeConfig(c))).toEqual(c);
    expect(serializeConfig(c).endsWith('\n')).toBe(true);
  });
});

describe('withEnvironment', () => {
  // no requirement: a run for testing, from the environment
  it('lets GOM_SERVER win over the file, and leaves the rest', () => {
    const file = { ...DEFAULT_CONFIG, server: 'https://file.example.org', level: 'name' as const };
    expect(withEnvironment(file, { GOM_SERVER: 'http://127.0.0.1:5080' })).toEqual({ ...file, server: 'http://127.0.0.1:5080' });
  });

  // no requirement: a run for testing, from the environment
  it('ignores a value that is not a usable address, and an empty one', () => {
    const file = { ...DEFAULT_CONFIG, server: 'https://file.example.org' };
    expect(withEnvironment(file, { GOM_SERVER: 'http://evil.example.org' })).toEqual(file);
    expect(withEnvironment(file, {})).toEqual(file);
  });
});

describe('allowedOrigins', () => {
  it('PLT-11: is nothing until a server is known, then the server alone', () => {
    expect(allowedOrigins(DEFAULT_CONFIG)).toEqual([]);
    expect(allowedOrigins({ ...DEFAULT_CONFIG, server: 'https://s.example.org' })).toEqual(['https://s.example.org']);
  });
});
