import { say } from '../say.js';
import type { NoteLevel } from '../desktop.js';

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
