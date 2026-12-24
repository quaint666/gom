import { signal } from '@preact/signals';
import type { Attachment, ChatMessage, Conversation, Failure, GroupMember, Person, Reply, User } from '../api.js';
import type { Shown } from './model.js';

/**
 * What the parts of the conversation page share. A value that is drawn is a signal behind an ordinary name: a part that reads it is
 * drawn again when it is set, so it is replaced, never edited in place. A message is replaced, never edited: a part that draws one tells a change by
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
  reads: { enabled: boolean; seqs: ReadonlyMap<string, number> };
  /** How far each other member's devices have it. */
  delivered: ReadonlyMap<string, number>;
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
  tray: readonly Readonly<TrayItem>[];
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

/** An object whose every name is a signal: read, it is followed; set to another value, whoever read it is drawn again. */
function signalled<T extends object>(values: T, changed: () => void): T {
  const out = {} as T;
  for (const key of Object.keys(values) as Array<keyof T>) {
    const held = signal(values[key]);
    Object.defineProperty(out, key, { enumerable: true, get: () => held.value, set: (value: T[keyof T]) => { if (Object.is(value, held.peek())) return; held.value = value; changed(); } });
  }
  return out;
}

/** A conversation not yet loaded, with the words kept for it. What only the sending and catching up count is plain. */
export function createThread(draft: string, changed: () => void = () => undefined): Thread {
  const drawn = signalled({
    messages: [], pending: [], hasMore: false, loading: false, loaded: false, reads: { enabled: false, seqs: new Map() }, delivered: new Map(),
    lastReadAtOpen: 0, unreadAtOpen: 0, jump: false, below: 0, pins: [], pinsOpen: false, editing: null, tray: [], replying: null, stick: true,
  } as Omit<Thread, 'draft' | 'cursor' | 'flushing' | 'retryTimer' | 'failures' | 'attempts'>, changed);
  // The words being typed are not drawn from: the field holds them, and a key pressed draws nothing by itself.
  return Object.assign(drawn, { draft, cursor: 0, flushing: false, retryTimer: null, failures: 0, attempts: new Map<string, number>() });
}

/** What the page itself shows, apart from the conversations' own. */
export interface PageState {
  me: User | null;
  chats: Conversation[] | null;
  openId: string | null;
  error: Failure | null;
  notice: string;
  offline: boolean;
  /** The menu of a message. `at` is where it was asked for (the pointer or the button), so a mouse gets it there; a finger always gets the sheet at the bottom. */
  menu: { id: string; confirming: boolean; hide?: boolean; removing?: boolean; at?: { x: number; y: number } } | null;
  /** The info panel beside a thread (its open or closed state is remembered on this device). */
  infoOpen: boolean;
  /** A phone: the conversation's information shown as its own page (never remembered). */
  infoPage: boolean;
  /** What is typed in the search above the list of conversations. */
  filter: string;
  /** Your friends, asked for when a search above the list starts, so it finds a friend you have not written to yet. */
  friends: Person[] | null;
  /** What copying a message said ("copied", or that it could not be), and the timer that takes it away. It shows just above the message field. */
  copyNote: { text: string; timer: number } | null;
  /** The members of each group asked for. */
  people: ReadonlyMap<string, GroupMember[]>;
  /** For a conversation opened with a mention in what was unread: the first such message, until it is brought into view. */
  mentionAt: ReadonlyMap<string, { id: string }>;
  /** Messages that just arrived from someone else in the open chat: they rise in once, and are forgotten a moment later. */
  fresh: ReadonlySet<string>;
}

export function createPageState(from: { openId: string | null; infoOpen: boolean }, changed: () => void = () => undefined): PageState {
  return signalled<PageState>({
    me: null, chats: null, error: null, notice: '', offline: false, menu: null, infoPage: false, filter: '', friends: null,
    copyNote: null, people: new Map(), mentionAt: new Map(), fresh: new Set(), ...from,
  }, changed);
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
