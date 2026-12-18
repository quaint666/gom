import { describe, expect, it } from 'vitest';
import { linuxAppPage } from '../Scripts/pkgsite.js';

describe('linuxAppPage', () => {
  it('PLT-14: is the install page on GitHub Pages for a repository on GitHub, in lower case for the owner', () => {
    expect(linuxAppPage('https://github.com/quaint666/gom')).toBe('https://quaint666.github.io/gom/');
    expect(linuxAppPage('https://github.com/Some-Owner/my.repo/')).toBe('https://some-owner.github.io/my.repo/');
  });
  it('PLT-14: is the latest release page for any other address, and nothing without one', () => {
    expect(linuxAppPage('https://git.example.org/team/gom')).toBe('https://git.example.org/team/gom/releases/latest');
    expect(linuxAppPage('https://github.com/quaint666')).toBe('https://github.com/quaint666/releases/latest');
    expect(linuxAppPage('')).toBe('');
  });
});
