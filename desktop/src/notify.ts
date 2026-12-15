import { Notification } from 'electron';
import { createNoteBook } from './notes.js';

/** Desktop notifications, one per conversation; a click is handed to `open` with the conversation it was for. */
export function createNotifier(icon: string, open: (conversation: string) => void) {
  const book = createNoteBook<Notification>();
  return {
    show(conversation: string, text: { title: string; body: string }): void {
      if (!Notification.isSupported()) return;
      const note = new Notification({ title: text.title, body: text.body, icon, silent: false });
      note.on('click', () => { book.forget(conversation, note); open(conversation); });
      note.on('close', () => book.forget(conversation, note));
      book.put(conversation, note);
      note.show();
    },
    clear: (conversation: string): void => book.clear(conversation),
    clearAll: (): void => book.clearAll(),
  };
}
