/** What a notification may hold. A title and a few lines are what a notification area shows; the rest is cut. */
export const MAX_TITLE = 100;
export const MAX_BODY = 300;

/** Marks that reorder or hide text (a right-to-left override), which a message could use to pass one thing off as another. */
const BIDI = /[‪-‮⁦-⁩]/g;
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

const cut = (s: string, max: number): string => { const chars = [...s]; return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`; };

/**
 * The words of a notification, made safe to hand to the desktop. A notification area shows a body as markup (bold, italic, and
 * links you can click), and Electron passes the text on as it is (seen on Linux with a stand-in notification service), so a message
 * written as `<a href="…">` would be a link in the corner of the screen. The body's `&`, `<` and `>` are escaped, after it is
 * cut (an escape is never cut in half). The title is plain text, on one line.
 */
export function notificationText(title: string, body: string): { title: string; body: string } {
  const clean = (s: string): string => s.replace(BIDI, '').replace(CONTROL, '');
  const oneLine = (s: string): string => clean(s).replace(/\s+/g, ' ').trim();
  const lines = clean(body).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return {
    title: cut(oneLine(title), MAX_TITLE),
    body: cut(lines, MAX_BODY).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  };
}
