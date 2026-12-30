/**
 * Whether nothing of the words shows: only spaces, control and format characters, and the few characters drawn as nothing. Words
 * like that are no words (MSG-70). The server's `PlainText.ShowsNothing` is the same list.
 */
export const showsNothing = (words: string): boolean =>
  /^[\s\p{Cc}\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u2800\u3164\uFE00-\uFE0F\uFFA0\u{E0100}-\u{E01EF}]*$/u.test(words);
