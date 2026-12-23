/**
 * What a person typed that this browser holds: messages not yet sent (kept until the server answers) and drafts (this tab only).
 * Signing out or deleting the account removes both (ACC-27); a session ended any other way keeps them for the next sign-in.
 */
import type { OutboxItem } from './pages/chat.js';

const outboxKey = (gomId: string): string => `gom-outbox:${gomId}`;
const draftPrefix = (gomId: string): string => `gom-draft:${gomId}:`;
/** Stamped on signing out. A page still holding the person's words from before the stamp must not write them back. */
const FORGOT = 'gom-forgot:';

const stamp = (gomId: string): string | null => { try { return localStorage.getItem(FORGOT + gomId); } catch { return null; } };

/** Whether the person has signed out, here or in another tab, since now. Asked of the storage itself, so no signal need arrive first. */
function signedOutSince(gomId: string): () => boolean {
  const then = stamp(gomId);
  return () => stamp(gomId) !== then;
}

export function outboxStore(gomId: string): { load(): OutboxItem[]; save(items: OutboxItem[]): void } {
  const key = outboxKey(gomId);
  const closed = signedOutSince(gomId);
  return {
    load: () => {
      try { const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(parsed) ? (parsed as OutboxItem[]) : []; } catch { return []; }
    },
    // Storage can be full or switched off (private browsing): then the queue still works until the page closes.
    save: (items) => {
      if (closed()) return;
      try { if (items.length === 0) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(items)); } catch { /* keep going without it */ }
    },
  };
}

/** This tab only (sessionStorage): a reload keeps the words, closing the tab drops them, so nothing typed stays on a shared device. */
export function draftStore(gomId: string): { load(conversation: string): string; save(conversation: string, text: string): void } {
  const key = (conversation: string): string => draftPrefix(gomId) + conversation;
  const closed = signedOutSince(gomId);
  return {
    load: (conversation) => { try { return sessionStorage.getItem(key(conversation)) ?? ''; } catch { return ''; } },
    save: (conversation, text) => {
      if (closed()) return;
      try { if (text === '') sessionStorage.removeItem(key(conversation)); else sessionStorage.setItem(key(conversation), text); } catch { /* kept until the page closes */ }
    },
  };
}

/** Messages, not rows: one sent again with the same id is the same message, to the server too. */
export const unsentCount = (gomId: string): number => new Set(outboxStore(gomId).load().map((item) => item.clientId)).size;

function dropDrafts(gomId: string): void {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(draftPrefix(gomId))) sessionStorage.removeItem(key);
  } catch { /* storage off: there is nothing held */ }
}

/** On signing out or deleting the account. */
export function forgetTyped(gomId: string): void {
  dropDrafts(gomId);
  try {
    localStorage.removeItem(outboxKey(gomId));
    localStorage.setItem(FORGOT + gomId, crypto.randomUUID());
  } catch { /* storage off: there is nothing held */ }
}

/** Every page listens, so signing out in one tab removes the drafts the others hold: each tab has its own. */
export function watchForget(): void {
  addEventListener('storage', (event) => {
    if (event.key?.startsWith(FORGOT)) dropDrafts(event.key.slice(FORGOT.length));
  });
}
