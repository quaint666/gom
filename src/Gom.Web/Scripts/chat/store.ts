import type { Attachment, ChatMessage, Failure, Reply } from '../api.js';
import type { Shown } from './model.js';

/**
 * The shapes the parts of the conversation page share. A message is replaced, never edited: a part that draws one tells a change by
 * the object being another one, so the types refuse the edit.
 */

/**
 * Something chosen for the next message. A video is made smaller on this device first ('converting', with its progress), once:
 * `prepared` says that step is behind it, and `poster` is its still picture, sent after it.
 */
export interface TrayItem {
  key: number; name: string; file: File | null; state: 'waiting' | 'converting' | 'uploading' | 'done' | 'failed'; progress: number; attachment?: Attachment; error?: Failure;
  prepared?: boolean; poster?: Blob | null; preview?: string;
  /** A voice message: sent on its own as soon as it is up. */
  voice?: boolean;
}

export interface Thread {
  messages: readonly Readonly<ChatMessage>[];
  pending: readonly Readonly<Shown>[];
  hasMore: boolean;
  loading: boolean;
  loaded: boolean;
  /** The last step of the stream this device knows of. It runs ahead of the newest message when a message was taken back. */
  cursor: number;
  /** How far each other member has read, if you and they both share it. */
  reads: { enabled: boolean; seqs: Map<string, number> };
  /** How far each other member's devices have it. */
  delivered: Map<string, number>;
  /** What you had read, and how many were new, when you opened it: the "new messages" divider. */
  lastReadAtOpen: number;
  unreadAtOpen: number;
  /** Opened with unread messages: the next time the divider is drawn, scroll to it instead of to the bottom. */
  jump: boolean;
  /** Messages from others that arrived while you were reading further up. */
  below: number;
  /** The messages pinned to the top, newest pin first. */
  pins: readonly Readonly<ChatMessage>[];
  /** Whether the list of pins (more than the newest) is open. */
  pinsOpen: boolean;
  /** The message of yours whose words are being changed in the composer. */
  editing: { id: string } | null;
  draft: string;
  /** The pictures and files chosen for the next message. */
  tray: TrayItem[];
  /** The message the next one will answer, shown above the composer. */
  replying: Reply | null;
  stick: boolean;
  /** True while one message of this conversation is on its way: they go out one at a time, in the order written. */
  flushing: boolean;
  retryTimer: number | null;
  /** Failed attempts in a row, for the wait before the next one. */
  failures: number;
  /** Attempts per message that the server (not the network) turned away. */
  attempts: Map<string, number>;
}

/** Adds a message of yours that is on its way, after the others. */
export function addPending(t: Thread, message: Shown): void {
  t.pending = [...t.pending, message];
}

/** Replaces a message on its way with one in another state, its last error gone unless a new one is given. One no longer there stays gone. */
export function setPending(t: Thread, clientId: string, state: NonNullable<Shown['state']>, error?: Failure): void {
  t.pending = t.pending.map((p) => {
    if (p.clientId !== clientId) return p;
    const { error: _last, ...rest } = p;
    return { ...rest, state, ...(error ? { error } : {}) };
  });
}
