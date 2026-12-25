/** A file of its own, so the service worker's script can use it without the page's strings and limits. */
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** The first characters as a person counts them, with nothing added: what the server puts in a notification (NOT-2). */
export const firstChars = (text: string, chars: number): string => [...graphemes.segment(text)].slice(0, chars).map((s) => s.segment).join('');
