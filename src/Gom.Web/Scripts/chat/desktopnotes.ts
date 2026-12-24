import { say } from '../say.js';
import type { Desktop, NoteLevel } from '../desktop.js';

/**
 * What a desktop notification says for a new message, at the person's level (`desktop.ts`): the words as the list shows them, the
 * conversation's name over "a new message", or only "Gom" over "a new message". A conversation whose words are hidden never gives its
 * words away, whatever the level.
 */
export function noteText(title: string, line: string, level: NoteLevel, wordsHidden: boolean): { title: string; body: string } {
  const [appName, newMessage] = say.settings.pushPreview.nothing;
  if (level === 'nothing') return { title: appName, body: newMessage };
  if (level === 'name' || wordsHidden) return { title, body: say.settings.pushPreview.name[1] };
  return { title, body: line };
}

/**
 * The desktop notifications this page asked for: which message each conversation's one is about, so that one taken back does not
 * leave its words on the screen (only at the level that showed them, and without sound).
 */
export function createDesktopNotes(desktop: Pick<Desktop, 'notify' | 'settings'>) {
  const about = new Map<string, number>();
  return {
    announce(c: string, seq: number, title: string, line: string, wordsHidden: boolean): void {
      about.set(c, seq);
      desktop.notify({ c, ...noteText(title, line, desktop.settings().level, wordsHidden) });
    },
    /** Message `seq` was taken back; `unread` is false once it was read, when its notification is closed already. */
    recalled(c: string, seq: number, title: string, wordsHidden: boolean, unread: boolean, removed = false): void {
      if (about.get(c) !== seq) return;
      about.delete(c);
      if (unread && !wordsHidden && desktop.settings().level === 'words') desktop.notify({ c, title, body: removed ? say.chat.removedLine : say.chat.recalled, quiet: true });
    },
  };
}
