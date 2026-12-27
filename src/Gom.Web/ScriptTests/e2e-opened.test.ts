/** What a device goes by once it has opened an encrypted message: its mentions, and which of its versions it takes. */
import { describe, expect, it } from 'vitest';
import { heldMentions, written } from '../Scripts/e2e/named.js';
import { current, type Seen } from '../Scripts/e2e/opening.js';
import type { Content } from '../Scripts/e2e/envelope.js';

const me = { id: 'u1', displayName: 'Minh Tâm' };
const said = { mentions: ['u1', 'u2'], mentionsAll: true };

describe('the mentions of an encrypted message', () => {
  it.each([
    ['holds both', 'chào @Minh Tâm và @all', { mentions: ['u1', 'u2'], mentionsAll: true }],
    ['holds neither', 'chào cả nhà', { mentions: ['u2'] }],
    ['holds your name alone', '@minh tâm ơi', { mentions: ['u1', 'u2'] }],
    ['holds “@all” alone', '@ALL ăn cơm', { mentions: ['u2'], mentionsAll: true }],
    ['runs them into other words', 'x@all @Minh Tâmm', { mentions: ['u2'] }],
    ['has not opened', null, { mentions: ['u2'] }],
  ])('MSG-23: you and “@all” are lit only as the opened words hold them: the device %s', (_, words, held) => {
    expect(heldMentions(said, words, me)).toEqual(held);
  });

  it('MSG-23: a message that mentions others is left as it is, and so is the one given', () => {
    const others = { mentions: ['u2'] };
    expect(heldMentions(others, 'không ai', me)).toEqual({ mentions: ['u2'] });
    expect(said).toEqual({ mentions: ['u1', 'u2'], mentionsAll: true });
  });

  it('MSG-23: a name with marks that a pattern reads is taken as written', () => {
    expect(written('gọi @a.b (mẹ) nhé', 'a.b (mẹ)')).toBe(true);
    expect(written('gọi @axb nhé', 'a.b')).toBe(false);
    expect(written('@ nhé', '')).toBe(false);
  });
});

describe('which version of a message is taken', () => {
  const words: Content = { text: 'x' };
  const sticker = { sticker: 'cat/1' } as unknown as Content;
  it.each<[string, Content, number, Seen | undefined, boolean]>([
    ['the first one', words, 0, undefined, true],
    ['the same one again', words, 2, { n: 2 }, true],
    ['a newer edit', words, 3, { n: 2 }, true],
    ['an older edit offered again', words, 1, { n: 2 }, false],
    ['the original after an edit', words, 0, { n: 1 }, false],
    ['a sticker as sent', sticker, 0, undefined, true],
    ['an edit into a sticker', sticker, 1, undefined, false],
    ['an edit of what was a sticker', words, 1, { n: 0, sticker: true }, false],
  ])('E2E-41: %s', (_, content, revision, seen, taken) => {
    expect(current(content, revision, seen)).toBe(taken);
  });
});
