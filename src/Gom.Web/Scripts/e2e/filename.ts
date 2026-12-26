/**
 * A file name from inside an encrypted message, made safe to show and to save: the server's rule for a name it can read
 * (Uploads/FileNames.cs), which it cannot apply to one it never sees (MED-3, E2E-75).
 */
/** Counted in code points. */
const MAX_NAME = 120;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** Controls, the invisible marks that turn text around, halves of a pair, and what Unicode has not given out. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Cn}\p{Co}]/gu;
const points = (text: string): number => [...text].length;

/** The start of the text in at most this many code points, never ending inside a letter. */
function cut(text: string, most: number): string {
  let kept = '', used = 0;
  for (const { segment } of graphemes.segment(text)) {
    used += points(segment);
    if (used > most) break;
    kept += segment;
  }
  return kept;
}

/** '' when nothing is left of it: the page then says what it calls a file with no name. */
export function cleanName(given: string): string {
  // Only the last part: a path from the sender's device is never kept.
  const last = given.slice(Math.max(given.lastIndexOf('/'), given.lastIndexOf('\\')) + 1);
  const clean = last.replace(UNSEEN, '').trim().replace(/^\.+|\.+$/g, '').trim();
  if (points(clean) <= MAX_NAME) return clean;
  // The end is kept, where the type is.
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 12 ? clean.slice(dot) : '';
  return cut(clean.slice(0, clean.length - ext.length), MAX_NAME - points(ext)) + ext;
}
