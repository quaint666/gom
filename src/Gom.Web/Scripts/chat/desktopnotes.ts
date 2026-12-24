import { say } from '../say.js';
import type { Desktop, NoteLevel } from '../desktop.js';

/**
 * What a desktop notification says for a new message, at the person's level (`desktop.ts`): the words as the list shows them, the
 * conversation's name over "a new message", or only "Gom" over "a new message". A conversation whose words are hidden never gives its
 * words away, whatever the level.
 */
export function noteText(title: string, line: string, level: NoteLevel, wordsHidden: boolean, mention?: Mention): { title: string; body: string } {
  const [appName, newMessage] = say.settings.pushPreview.nothing;
  if (level === 'nothing') return { title: appName, body: mention?.you ? say.chat.namedYouUnnamed : newMessage };
  const what = level === 'name' || wordsHidden ? say.settings.pushPreview.name[1] : line;
  if (mention === undefined) return { title, body: what };
  return { title, body: (mention.you ? say.chat.namedYou : say.chat.namedAll)(mention.by, what) };
}

/** A group message that names you (`you`), or everyone: the notification says so, and `line` is then without the writer's name. */
export interface Mention { you: boolean; by: string }

/** Where a notification stands in for a conversation's id: a click on one opens the account's cards, or Contacts. */
export const ACCOUNT_NOTE = 'account';
export const REQUESTS_NOTE = 'requests';

/**
 * The desktop notifications this page asked for: which message each conversation's one is about, so that one taken back does not
 * leave its words on the screen (only at the level that showed them, and without sound). And the news a browser gets by push: the
 * person's account and friend requests, worded at this computer's level as the server words them (PLT-34).
 */
export function createDesktopNotes(desktop: Pick<Desktop, 'notify' | 'settings'>) {
  const about = new Map<string, number>();
  return {
    announce(c: string, seq: number, title: string, line: string, wordsHidden: boolean, mention?: Mention): void {
      about.set(c, seq);
      desktop.notify({ c, ...noteText(title, line, desktop.settings().level, wordsHidden, mention) });
    },
    account(words: string): void {
      desktop.notify({ c: ACCOUNT_NOTE, title: say.settings.pushPreview.nothing[0], body: words });
    },
    friendRequest(name: string): void {
      desktop.notify({ c: REQUESTS_NOTE, title: say.settings.pushPreview.nothing[0], body: desktop.settings().level === 'nothing' ? say.friends.someoneWantsFriend : say.friends.wantsFriend(name) });
    },
    /** Message `seq` was taken back; `unread` is false once it was read, when its notification is closed already. */
    recalled(c: string, seq: number, title: string, wordsHidden: boolean, unread: boolean, removed = false): void {
      if (about.get(c) !== seq) return;
      about.delete(c);
      if (unread && !wordsHidden && desktop.settings().level === 'words') desktop.notify({ c, title, body: removed ? say.chat.removedLine : say.chat.recalled, quiet: true });
    },
  };
}
