import { describe, expect, it } from 'vitest';
import { newRecoveryKey, parseRecoveryKey } from '../Scripts/keys/recovery.js';

const bytes = Uint8Array.from({ length: 40 }, (_, i) => (i * 7 + 3) % 256);
const fixed = (n: number) => bytes.slice(0, n);

describe('the recovery key', () => {
  it('E2E-3: is 64 characters, in 16 groups of 4', () => {
    expect(newRecoveryKey(fixed)).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){15}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('E2E-3: written out for one set of bytes, so the alphabet and order cannot change unnoticed', () => {
    expect(newRecoveryKey(() => new Uint8Array(40))).toBe(Array(16).fill('0000').join('-'));
    expect(newRecoveryKey(() => new Uint8Array(40).fill(255))).toBe(Array(16).fill('ZZZZ').join('-'));
    expect(newRecoveryKey(() => Uint8Array.of(0x08, 0x86, 0x42, ...new Uint8Array(37))).startsWith('1234-')).toBe(true);
  });

  it('E2E-3: reads back as the bytes it was made from', () => {
    expect(parseRecoveryKey(newRecoveryKey(fixed))).toEqual(bytes);
  });

  it('E2E-3: is read however it was typed: small letters, spaces, no dashes', () => {
    const key = newRecoveryKey(fixed);
    for (const typed of [key.toLowerCase(), key.replaceAll('-', ' '), `  ${key.replaceAll('-', '')}\n`]) expect(parseRecoveryKey(typed)).toEqual(bytes);
  });

  it('E2E-3: takes O for zero, and I or L for one', () => {
    const zeros = '0'.repeat(63);
    expect(parseRecoveryKey('O' + zeros)).toEqual(new Uint8Array(40));
    expect(parseRecoveryKey('I' + zeros)).toEqual(parseRecoveryKey('1' + zeros));
    expect(parseRecoveryKey('l' + zeros)).toEqual(parseRecoveryKey('1' + zeros));
  });

  it('E2E-14: refuses what is not a key', () => {
    for (const typed of ['', '0'.repeat(63), '0'.repeat(65), 'U' + '0'.repeat(63), '!' + '0'.repeat(63)]) expect(parseRecoveryKey(typed)).toBeNull();
  });

  it('E2E-3: is new each time', () => {
    expect(newRecoveryKey()).not.toBe(newRecoveryKey());
  });
});
