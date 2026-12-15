export interface Closable { close(): void }

/**
 * The notifications on screen, one per conversation: a new one replaces the one before it (a busy chat does not fill the screen),
 * and looking at a conversation closes its own. The shell keeps each notification here while it is shown, as a notification that
 * is let go of may never tell the shell it was clicked.
 */
export function createNoteBook<T extends Closable>() {
  const shown = new Map<string, T>();
  return {
    put(conversation: string, note: T): void { shown.get(conversation)?.close(); shown.set(conversation, note); },
    /** The notification was clicked or went away by itself; only that one is forgotten, never a newer one. */
    forget(conversation: string, note: T): void { if (shown.get(conversation) === note) shown.delete(conversation); },
    clear(conversation: string): void { const note = shown.get(conversation); shown.delete(conversation); note?.close(); },
    clearAll(): void { const all = [...shown.values()]; shown.clear(); for (const n of all) n.close(); },
    count: (): number => shown.size,
  };
}
