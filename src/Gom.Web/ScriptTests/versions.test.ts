import { describe, expect, it } from 'vitest';
import { olderThan } from '../Scripts/versions.js';

describe('olderThan', () => {
  // no requirement: a helper whose result other tests check
  it('compares major, then minor, then patch, as numbers', () => {
    expect(olderThan('3.3.2', '3.4.0')).toBe(true);
    expect(olderThan('3.3.9', '3.3.10')).toBe(true);
    expect(olderThan('2.9.9', '3.0.0')).toBe(true);
    expect(olderThan('3.4.0', '3.4.0')).toBe(false);
    expect(olderThan('3.4.1', '3.4.0')).toBe(false);
    expect(olderThan('4.0.0', '3.9.9')).toBe(false);
  });
  // no requirement: a helper whose result other tests check
  it('says no to anything that is not three plain numbers', () => {
    for (const odd of ['', 'dev', '3.4', '3.4.0-beta', '3.4.0.1', 'v3.4.0', '3.x.0', 'x.4.0']) {
      expect(olderThan(odd, '3.4.0'), odd).toBe(false);
      expect(olderThan('3.3.0', odd), odd).toBe(false);
    }
  });
});
