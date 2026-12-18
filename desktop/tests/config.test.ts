import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, allowedOrigins, parseConfig, serializeConfig, withEnvironment } from '../src/config.js';

describe('the config\'s defaults', () => {
  it('PLT-12, PLT-19: write out their values: no server until asked, notifications on at the words, closing keeps it in the tray, not yet asked', () => {
    expect(DEFAULT_CONFIG).toEqual({ server: null, alsoAllow: [], notifications: true, level: 'words', closeToTray: true, startAtLogin: false, closeAsked: false });
  });
});

describe('parseConfig', () => {
  // no requirement: a damaged or hand-edited settings file
  it('is the defaults when there is no file, or it is damaged or not an object', () => {
    for (const text of [null, '', '{not json', '[]', '"x"', 'null', '42']) expect(parseConfig(text)).toEqual(DEFAULT_CONFIG);
  });

  // no requirement: a damaged or hand-edited settings file
  it('keeps what a file holds, once it is valid', () => {
    const text = JSON.stringify({ server: 'https://gom.example.org', alsoAllow: ['https://login.example.net'], notifications: false, level: 'name', closeToTray: false, startAtLogin: true, closeAsked: true });
    expect(parseConfig(text)).toEqual({ server: 'https://gom.example.org', alsoAllow: ['https://login.example.net'], notifications: false, level: 'name', closeToTray: false, startAtLogin: true, closeAsked: true });
  });

  // no requirement: a damaged or hand-edited settings file
  it('takes the default for each part that is not usable, and keeps the rest', () => {
    const text = JSON.stringify({ server: 'ftp://nope', alsoAllow: 'x', notifications: 'yes', level: 'loud', closeToTray: 1, startAtLogin: 'yes', closeAsked: true });
    expect(parseConfig(text)).toEqual({ ...DEFAULT_CONFIG, closeAsked: true });
  });

  it('PLT-11: accepts only the addresses a person could have typed, reduced to their origin, once each', () => {
    const text = JSON.stringify({ server: 'gom.example.org/c/1', alsoAllow: ['https://a.example.org/x', 'https://a.example.org', 'http://insecure.example.org', 7, 'javascript://x'] });
    const c = parseConfig(text);
    expect(c.server).toBe('https://gom.example.org');
    expect(c.alsoAllow).toEqual(['https://a.example.org']);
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
  it('lets GOM_SERVER and GOM_ALSO_ALLOW win over the file, and leaves the rest', () => {
    const file = { ...DEFAULT_CONFIG, server: 'https://file.example.org', alsoAllow: ['https://file-login.example.org'], level: 'name' as const };
    const c = withEnvironment(file, { GOM_SERVER: 'http://127.0.0.1:5080', GOM_ALSO_ALLOW: 'https://a.example.org, https://b.example.org ,,' });
    expect(c.server).toBe('http://127.0.0.1:5080');
    expect(c.alsoAllow).toEqual(['https://a.example.org', 'https://b.example.org']);
    expect(c.level).toBe('name');
  });

  // no requirement: a run for testing, from the environment
  it('ignores a value that is not a usable address, and an empty one', () => {
    const file = { ...DEFAULT_CONFIG, server: 'https://file.example.org', alsoAllow: ['https://x.example.org'] };
    expect(withEnvironment(file, { GOM_SERVER: 'http://evil.example.org', GOM_ALSO_ALLOW: '' })).toEqual(file);
    expect(withEnvironment(file, {})).toEqual(file);
  });
});

describe('allowedOrigins', () => {
  it('PLT-11: is nothing until a server is known, then the server and what is also allowed', () => {
    expect(allowedOrigins(DEFAULT_CONFIG)).toEqual([]);
    expect(allowedOrigins({ ...DEFAULT_CONFIG, server: 'https://s.example.org', alsoAllow: ['https://l.example.org', 'https://s.example.org'] }))
      .toEqual(['https://s.example.org', 'https://l.example.org']);
  });
});
