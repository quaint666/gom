/**
 * Where a picture of a message is shown from: the server's address, or, for a sealed one, the address of what this device opened
 * (e2e/files.ts). The page never asks the server to show a sealed one.
 */
import type { Attachment, HeldAttachment } from '../api.js';
import type { SealedFiles } from '../e2e/files.js';
import * as icons from '../view/icons.js';
import { say } from '../say.js';

/** A picture with nothing in it, which holds the place of one still on its way. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export const isSealed = (a: Attachment): boolean => (a as HeldAttachment).sealed !== undefined;

/** The address to show it (or its small version) by; null while it is being fetched and opened; false when it cannot be. */
export function pictureSrc(files: SealedFiles | undefined, a: Attachment, small: boolean): string | null | false {
  if (!isSealed(a)) return `/api/attachments/${a.id}${small ? '/thumb' : ''}`;
  return files === undefined ? false : files.url(a, small);
}

/** What an `<img>` is given: its place is held while the picture is on its way. */
export const pictureProps = (src: string | null, alt: string, extra = '') =>
  src === null ? { src: BLANK, alt: say.chat.opening, class: `${extra} opening`.trim() } : { src, alt, ...(extra === '' ? {} : { class: extra }) };

export const openingWords = (src: string | null) => (src === null ? <span class="opening-words" aria-hidden="true">{say.chat.opening}</span> : null);

/** In place of a sealed file that cannot be shown here: nothing of it is (E2E-74). */
export const cannotOpen = (a: Attachment) => (
  <div key={a.id} class="filecard removed" data-cannot-open={a.id}>{icons.file()}<span class="fi"><b>{say.chat.fileCannotOpen}</b></span></div>
);
