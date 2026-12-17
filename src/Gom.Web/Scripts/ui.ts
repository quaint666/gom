import { say } from './say.js';

/** What the pages share that is not drawing (that is `view/ui.tsx`): times, where pictures are fetched from, and dialogs' shades. */

const dateFormat = new Intl.DateTimeFormat(say.locale, { dateStyle: 'medium', timeStyle: 'short' });
export const formatTime = (iso: string): string => dateFormat.format(new Date(iso));

/**
 * Whether the page is what the person is looking at. A browser window can be shown and still behind another, so there it must also
 * have the focus; the Android app has one window, and its web view does not always report focus.
 */
export const inFront = (inApp: boolean): boolean => document.visibilityState === 'visible' && (inApp || document.hasFocus());

/** The device asks for less motion: moving pictures are then shown still. */
const stillAsked = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Where a profile picture is fetched from, by its id. A moving one moves: the small round ones ask for it where it moves (else they get
 * the small still one), and `large` is for a picture shown big. Where less motion is asked for, it is the small still one all the same.
 */
export const avatarUrl = (picture: string, large = false): string => `/api/avatars/${encodeURIComponent(picture)}${stillAsked() ? '' : large ? '/large' : '?moving=1'}`;

/** The same, to be looked at on its own: always the large one; where less motion is asked for, a moving one is then sent still. */
export const viewedAvatarUrl = (picture: string): string => `/api/avatars/${encodeURIComponent(picture)}/large${stillAsked() ? '?still=1' : ''}`;
export const coverUrl = (cover: string): string => `/api/covers/${encodeURIComponent(cover)}`;

/**
 * A tap or click outside an open dialog (on its shade) closes it, as the X does. The shade's clicks reach the dialog itself, and so do
 * those on its own padding, so where the pointer was decides. (`closedby="any"` does this in Chrome 134+, not yet in Safari.)
 */
export const outside = (close: () => void) => (e: MouseEvent) => {
  const d = e.currentTarget as HTMLElement;
  if (e.target !== d) return;
  const r = d.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
};
