/**
 * What a person typed that this browser holds: messages not yet sent (kept until the server answers) and drafts (this tab only;
 * in the Linux app, kept over a restart).
 * Signing out or deleting the account removes both (ACC-27); a session ended any other way keeps them for the next sign-in.
 */
import { isBundled } from './bundled.js';
import type { OutboxItem, OutboxStore } from './pages/chat.js';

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

/**
 * The unsent messages, shared by every page of this person's. Each change is to one message: a page that wrote its whole list would
 * erase what another had added, and put back what another had sent.
 */
export function outboxStore(gomId: string): OutboxStore {
  const key = outboxKey(gomId);
  const closed = signedOutSince(gomId);
  const load = (): OutboxItem[] => {
    try { const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(parsed) ? (parsed as OutboxItem[]) : []; } catch { return []; }
  };
  // Storage can be full or switched off (private browsing): then the queue still works until the page closes.
  const save = (items: OutboxItem[]): void => {
    if (closed()) return;
    try { if (items.length === 0) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(items)); } catch { /* keep going without it */ }
  };
  return {
    load,
    add: (item) => save([...load().filter((x) => x.clientId !== item.clientId), item]),
    // Only what is still there: a message sent or thrown away elsewhere stays gone.
    update: (item) => {
      const items = load();
      if (items.some((x) => x.clientId === item.clientId)) save(items.map((x) => (x.clientId === item.clientId ? item : x)));
    },
    remove: (clientId) => {
      const items = load();
      const rest = items.filter((x) => x.clientId !== clientId);
      if (rest.length < items.length) save(rest);
    },
  };
}

/**
 * In a browser, this tab only (sessionStorage): a reload keeps the words, closing the tab drops them, so nothing typed stays on a
 * shared device. The Linux app is one person's and is restarted to update it, so there they are kept (PLT-45).
 */
const draftsIn = (): Storage => (isBundled() ? localStorage : sessionStorage);

export function draftStore(gomId: string): { load(conversation: string): string; save(conversation: string, text: string): void } {
  const key = (conversation: string): string => draftPrefix(gomId) + conversation;
  const closed = signedOutSince(gomId);
  return {
    load: (conversation) => { try { return draftsIn().getItem(key(conversation)) ?? ''; } catch { return ''; } },
    save: (conversation, text) => {
      if (closed()) return;
      try { if (text === '') draftsIn().removeItem(key(conversation)); else draftsIn().setItem(key(conversation), text); } catch { /* kept until the page closes */ }
    },
  };
}

export const unsentCount = (gomId: string): number => outboxStore(gomId).load().length;

/** Everyone this browser holds unsent messages or drafts for, for a sign-out that cannot ask who is signed in (PLT-45). */
export function typedOwners(): string[] {
  try {
    const found = [
      ...Object.keys(localStorage).filter((k) => k.startsWith(outboxKey(''))).map((k) => k.slice(outboxKey('').length)),
      ...Object.keys(draftsIn()).filter((k) => k.startsWith('gom-draft:')).map((k) => k.split(':')[1]!),
    ];
    return [...new Set(found)];
  } catch { return []; }
}

function dropDrafts(gomId: string): void {
  try {
    const drafts = draftsIn();
    for (const key of Object.keys(drafts)) if (key.startsWith(draftPrefix(gomId))) drafts.removeItem(key);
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
