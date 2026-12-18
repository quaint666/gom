import { describe, expect, it } from 'vitest';
import { ALLOWED_PERMISSIONS, decideNavigation, mayUseBridge, originOf, permissionAllowed } from '../src/guard.js';

const SERVER = 'https://gom.example.org';
const allowed = [SERVER, 'https://login.example.net'];

describe('originOf', () => {
  // no requirement: a helper the checks above rest on
  it('gives the origin as parsed, and nothing for what has none', () => {
    expect(originOf('https://gom.example.org/c/1?x#y')).toBe(SERVER);
    expect(originOf('https://gom.example.org:8443/')).toBe('https://gom.example.org:8443');
    for (const a of ['javascript:alert(1)', 'data:text/html,hi', 'about:blank', 'not a url', '']) expect(originOf(a)).toBeNull();
  });
});

describe('decideNavigation', () => {
  it('PLT-11: keeps the server\'s pages, and the others that are allowed, in the window', () => {
    expect(decideNavigation(`${SERVER}/c/1`, allowed)).toBe('allow');
    expect(decideNavigation('https://login.example.net/auth', allowed)).toBe('allow');
  });

  it('PLT-11: hands other web and mail links to the system', () => {
    for (const a of ['https://example.com/', 'http://example.com/', 'mailto:someone@example.com']) expect(decideNavigation(a, allowed)).toBe('external');
  });

  it('PLT-11: does not take an address for the server by how it starts', () => {
    for (const a of ['https://gom.example.org.evil.example/', 'https://gom.example.org@evil.example/', 'http://gom.example.org/', 'https://gom.example.org:444/', 'https://sub.gom.example.org/'])
      expect(decideNavigation(a, allowed)).toBe('external');
  });

  it('PLT-11: refuses what is not a web or mail link', () => {
    for (const a of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'chrome://gpu', 'gom://x', 'ftp://example.com', 'not a url', ''])
      expect(decideNavigation(a, allowed)).toBe('deny');
  });

  it('PLT-11: allows nothing while no server is known', () => {
    expect(decideNavigation(`${SERVER}/`, [])).toBe('external');
  });
});

describe('permissionAllowed', () => {
  it('PLT-11: writes out what Gom may ask for', () => {
    expect(ALLOWED_PERMISSIONS).toEqual(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock']);
  });

  it('PLT-11: says yes only to the server\'s own pages, and only for those', () => {
    for (const p of ALLOWED_PERMISSIONS) expect(permissionAllowed(p, SERVER, SERVER)).toBe(true);
    for (const p of ['geolocation', 'midi', 'clipboard-read', 'openExternal', 'hid', 'serial', 'pointerLock', 'unknown']) expect(permissionAllowed(p, SERVER, SERVER)).toBe(false);
    expect(permissionAllowed('media', 'https://login.example.net', SERVER)).toBe(false);
    expect(permissionAllowed('media', null, SERVER)).toBe(false);
    expect(permissionAllowed('media', SERVER, null)).toBe(false);
  });
});

describe('mayUseBridge', () => {
  it('PLT-11: is for the server\'s own pages alone', () => {
    expect(mayUseBridge(SERVER, SERVER)).toBe(true);
    expect(mayUseBridge('https://login.example.net', SERVER)).toBe(false);
    expect(mayUseBridge(null, SERVER)).toBe(false);
    expect(mayUseBridge(SERVER, null)).toBe(false);
  });
});
