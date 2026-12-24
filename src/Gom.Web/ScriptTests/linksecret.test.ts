import { describe, expect, it } from 'vitest';
import { fromAddress } from '../Scripts/linksecret.js';

describe('what a link\'s address names', () => {
  it('INV-14: a new link\'s secret is read after the "#"', () => {
    expect(fromAddress({ pathname: '/join/', hash: '#abc-_1' })).toBe('abc-_1');
    expect(fromAddress({ pathname: '/reset/', hash: '#abc-_1' })).toBe('abc-_1');
  });

  it('INV-14: a link made before still has it in the path', () => {
    expect(fromAddress({ pathname: '/join/abc', hash: '' })).toBe('abc');
    expect(fromAddress({ pathname: '/reset/abc', hash: '#top' })).toBe('abc');
  });

  it('INV-14: an address with neither names nothing', () => {
    expect(fromAddress({ pathname: '/join', hash: '' })).toBe('');
    expect(fromAddress({ pathname: '/join/%E0%A4%A', hash: '' })).toBe('');
  });
});
