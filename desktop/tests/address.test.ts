import { describe, expect, it } from 'vitest';
import { parseAddress } from '../src/address.js';

describe('parseAddress', () => {
  it('takes a bare name as https, and gives the origin', () => {
    expect(parseAddress('gom.example.org')).toEqual({ ok: true, origin: 'https://gom.example.org' });
    expect(parseAddress('  https://Gom.Example.org/  ')).toEqual({ ok: true, origin: 'https://gom.example.org' });
  });

  it('keeps a port, and drops a path, a query and a fragment (a pasted link to a chat still finds the server)', () => {
    expect(parseAddress('https://gom.example.org:8443/c/123?x=1#top')).toEqual({ ok: true, origin: 'https://gom.example.org:8443' });
  });

  it('takes plain http only for this computer itself', () => {
    expect(parseAddress('http://127.0.0.1:5080')).toEqual({ ok: true, origin: 'http://127.0.0.1:5080' });
    expect(parseAddress('http://localhost:5080/sign-in')).toEqual({ ok: true, origin: 'http://localhost:5080' });
    expect(parseAddress('http://[::1]:5080')).toEqual({ ok: true, origin: 'http://[::1]:5080' });
    expect(parseAddress('http://gom.example.org')).toEqual({ ok: false, reason: 'insecure' });
    expect(parseAddress('http://192.168.1.10:5080')).toEqual({ ok: false, reason: 'insecure' });
    expect(parseAddress('http://127.0.0.1.example.org')).toEqual({ ok: false, reason: 'insecure' });
  });

  it('refuses nothing typed, and what is not an address', () => {
    expect(parseAddress('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAddress('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAddress('https://')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAddress('not an address')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses schemes that are not web pages', () => {
    for (const a of ['javascript://example.org/%0Aalert(1)', 'file:///etc/passwd', 'ftp://gom.example.org', 'data://text/html,hi', 'chrome://settings'])
      expect(parseAddress(a)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses an address with a user name or a password in it', () => {
    expect(parseAddress('https://me:secret@gom.example.org')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAddress('https://me@gom.example.org')).toEqual({ ok: false, reason: 'invalid' });
  });
});
