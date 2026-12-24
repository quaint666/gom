import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAddress } from '../src/address.js';

describe('parseAddress', () => {
  it('PLT-11: takes a bare name as https, and gives the origin', () => {
    expect(parseAddress('gom.example.org')).toEqual({ ok: true, origin: 'https://gom.example.org' });
    expect(parseAddress('  https://Gom.Example.org/  ')).toEqual({ ok: true, origin: 'https://gom.example.org' });
  });

  it('PLT-11: keeps a port, and drops a path, a query and a fragment (a pasted link to a chat still finds the server)', () => {
    expect(parseAddress('https://gom.example.org:8443/c/123?x=1#top')).toEqual({ ok: true, origin: 'https://gom.example.org:8443' });
  });

  it('PLT-11: takes plain http only for this computer itself', () => {
    expect(parseAddress('http://127.0.0.1:5080')).toEqual({ ok: true, origin: 'http://127.0.0.1:5080' });
    expect(parseAddress('http://localhost:5080/sign-in')).toEqual({ ok: true, origin: 'http://localhost:5080' });
    expect(parseAddress('http://[::1]:5080')).toEqual({ ok: true, origin: 'http://[::1]:5080' });
    expect(parseAddress('http://gom.example.org')).toEqual({ ok: false, reason: 'insecure' });
    expect(parseAddress('http://192.168.1.10:5080')).toEqual({ ok: false, reason: 'insecure' });
    expect(parseAddress('http://127.0.0.1.example.org')).toEqual({ ok: false, reason: 'insecure' });
  });

  it('PLT-11: refuses nothing typed, and what is not an address', () => {
    expect(parseAddress('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAddress('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAddress('https://')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAddress('not an address')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('PLT-11: refuses schemes that are not web pages', () => {
    for (const a of ['javascript://example.org/%0Aalert(1)', 'file:///etc/passwd', 'ftp://gom.example.org', 'data://text/html,hi', 'chrome://settings'])
      expect(parseAddress(a)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('PLT-11: refuses an address with a user name or a password in it', () => {
    expect(parseAddress('https://me:secret@gom.example.org')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAddress('https://me@gom.example.org')).toEqual({ ok: false, reason: 'invalid' });
  });

  const token = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0uVw';
  it('PLT-11: keeps the path of an invite (the link someone was sent), and only that', () => {
    expect(token).toHaveLength(43);
    expect(parseAddress(`https://gom.example.org/join/${token}`)).toEqual({ ok: true, origin: 'https://gom.example.org', invite: `/join/${token}` });
    expect(parseAddress(`http://127.0.0.1:5080/join/${token}?x=1#y`)).toEqual({ ok: true, origin: 'http://127.0.0.1:5080', invite: `/join/${token}` });
    for (const path of [`/join/${token}/more`, `/join/${token.slice(1)}`, `/join/${token}x`, `/join/${token.replace('a', '!')}`, `/c/${token}`, `/JOIN/${token}`, '/join/', '/join', `//join/${token}`])
      expect(parseAddress(`https://gom.example.org${path}`), path).toEqual({ ok: true, origin: 'https://gom.example.org' });
  });

  it('INV-14: keeps a new invite\'s secret, which comes after "#"', () => {
    expect(parseAddress(`https://gom.example.org/join/#${token}`)).toEqual({ ok: true, origin: 'https://gom.example.org', invite: `/join/#${token}` });
    expect(parseAddress(`gom.example.org/join/#${token.slice(1)}`)).toEqual({ ok: true, origin: 'https://gom.example.org' });
  });

  // no requirement: the length of an invite's token
  it('has the invite token as long as the server makes it (32 random bytes in base64url, 43 characters)', () => {
    const tokens = readFileSync(new URL('../../src/Gom.Web/Auth/Tokens.cs', import.meta.url), 'utf8');
    expect(tokens).toContain('RandomNumberGenerator.GetBytes(32)');
    expect(Math.ceil((32 * 4) / 3)).toBe(43);
  });
});
