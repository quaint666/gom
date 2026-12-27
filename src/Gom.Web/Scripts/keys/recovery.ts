/**
 * The recovery key (docs/encryption.md §3, §6): 40 random bytes a person keeps, written as 64 characters in 16 groups of 4. The
 * alphabet is Crockford's base 32, which has no I, L, O or U, so a copy by hand is hard to get wrong. It never leaves the device.
 */
export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BYTES = 40;
const CHARACTERS = BYTES * 8 / 5;

export type RandomBytes = (length: number) => Uint8Array;
export const randomBytes: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

export function newRecoveryKey(random: RandomBytes = randomBytes): string {
  let text = '';
  let held = 0;
  let bits = 0;
  for (const byte of random(BYTES)) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET[(held >> bits) & 31];
    }
    held &= (1 << bits) - 1;
  }
  return text.match(/.{4}/g)!.join('-');
}

export const AS_WRITTEN = new RegExp(`^(?:[${ALPHABET}]{4}-){15}[${ALPHABET}]{4}$`);

/**
 * Whether this is a key exactly as Gom writes it, as a password manager fills it in: such a thing is never sent as a password
 * (E2E-18). Anything looser would refuse real passwords of 64 letters and digits.
 */
export const isRecoveryKeyAsWritten = (text: string): boolean => AS_WRITTEN.test(text.trim());

/** The bytes of a key as typed (any case, with or without the dashes and spaces), or null when it is not one. */
export function parseRecoveryKey(typed: string): Uint8Array | null {
  const text = typed.replace(/[\s-]/g, '').toUpperCase().replaceAll('O', '0').replace(/[IL]/g, '1');
  if (text.length !== CHARACTERS) return null;
  const bytes = new Uint8Array(BYTES);
  let held = 0;
  let bits = 0;
  let at = 0;
  for (const character of text) {
    const value = ALPHABET.indexOf(character);
    if (value < 0) return null;
    held = (held << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = held >> bits;
      held &= (1 << bits) - 1;
    }
  }
  return bytes;
}
