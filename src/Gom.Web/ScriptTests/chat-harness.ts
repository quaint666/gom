import { onTestFinished, vi } from 'vitest';
import type { ChatEvent, ChatMessage, Conversation } from '../Scripts/api.js';
import type { LiveControl, LiveHandlers } from '../Scripts/chat/live.js';
import { mountChat, type ChatDeps, type OutboxItem } from '../Scripts/pages/chat.js';
import type { Pusher } from '../Scripts/push.js';
import { outboxStore } from '../Scripts/typed.js';
import { fakeApi, ok } from './helpers.js';

/** The chat page's made-up world, shared by the jsdom tests and the real-browser ones. */

export const me = { id: 'u-mom', gomId: 'mom', displayName: 'Mẹ', isOwner: false };
export const C1 = '11111111-1111-4111-8111-111111111111';
export const C2 = '22222222-2222-4222-8222-222222222222';
export const NOW = new Date(Date.UTC(2026, 11, 10, 12, 30));
/** How far the page's clock has moved on from NOW (a test sets it to make time pass). */
export const later = { ms: 0 };
export const at = (hh: number, mm = 0) => new Date(Date.UTC(2026, 11, 10, hh, mm)).toISOString();

export const msg = (seq: number, from: 'mom' | 'minh', body = `m${seq}`, when = at(10, seq), conv = C1): ChatMessage => ({
  id: `id${seq}`, seq, conversationId: conv, clientId: `cl${seq}`, sender: from === 'mom' ? { id: 'u-mom', displayName: 'Mẹ' } : { id: 'u-minh', displayName: 'Minh' }, body, createdAt: when,
});
export const created = (m: ChatMessage): ChatEvent => ({ seq: m.seq, kind: 'created', message: m });
export const recalled = (m: ChatMessage, eventSeq: number): ChatEvent => ({ seq: eventSeq, kind: 'deleted', message: { ...m, body: '', deleted: true } });

export const chat = (id: string, name: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, kind: 'direct', title: name, peer: { id: `u-${name.toLowerCase()}`, gomId: name.toLowerCase(), displayName: name }, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null, ...extra,
});
export const withLast = (m: ChatMessage, extra: Partial<Conversation> = {}) =>
  chat(m.conversationId, m.sender.displayName, { lastSeq: m.seq, lastMessage: { seq: m.seq, body: m.body, createdAt: m.createdAt, sender: m.sender }, ...extra });

export interface Harness {
  api: ReturnType<typeof fakeApi>;
  handlers: () => LiveHandlers;
  live: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; sync: ReturnType<typeof vi.fn>; typing: ReturnType<typeof vi.fn>; retryNow: ReturnType<typeof vi.fn> };
  nav: { path: string; push: ReturnType<typeof vi.fn>; replace: ReturnType<typeof vi.fn>; back: ReturnType<typeof vi.fn<() => void>>; pop: () => void; history: string[] };
  go: ReturnType<typeof vi.fn>;
  visible: { value: boolean };
  coarse: { value: boolean };
  timers: { ms: number; fn: () => void; live: boolean }[];
  /** What the browser's storage holds for this person's unsent messages. */
  outbox: { items: OutboxItem[] };
  notes: ReturnType<typeof vi.fn>;
  /** The words kept for a reload, as "<gomId>:<conversation>" → words. */
  drafts: Map<string, string>;
  /** The page's answer to "would a reload lose something?", once it has handed it over. */
  busy: () => boolean;
}

/**
 * A page listens on the window for as long as the window lives. Here one window serves a whole file of tests, so what a page
 * puts there is taken off when its test ends; otherwise every earlier page is drawn again at each `offline` or `online`.
 */
function takenOffAfterTheTest(mount: () => void): void {
  const undo: (() => void)[] = [];
  const restore = [globalThis, document].map((target: EventTarget) => {
    const add = target.addEventListener;
    target.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      add.call(target, type, listener, options);
      undo.push(() => target.removeEventListener(type, listener, options));
    };
    return () => { target.addEventListener = add; };
  });
  try { mount(); } finally { restore.forEach((back) => back()); }
  onTestFinished(() => undo.forEach((off) => off()));
}

/** Draws the chat page into `root` against a made-up server and surroundings, and hands back what a test can watch and drive. */
export function startChat(root: HTMLElement, opts: { lastSeq?: Record<string, number>; outbox?: Harness['outbox']['items']; path?: string; chats?: Conversation[]; history?: Record<string, ChatMessage[]>; hasMore?: boolean; api?: Record<string, unknown>; pusher?: Pusher; prepareVideo?: ChatDeps['prepareVideo']; asSent?: ChatDeps['asSent']; recordVoice?: ChatDeps['recordVoice']; drafts?: Map<string, string>; secondTab?: boolean; keyboardImages?: ChatDeps['keyboardImages']; shares?: ChatDeps['shares']; calls?: ChatDeps['calls']; rooms?: ChatDeps['rooms']; viewing?: ChatDeps['viewing']; desktop?: ChatDeps['desktop']; report?: ChatDeps['report']; keysMissing?: ChatDeps['keysMissing']; encrypted?: boolean; files?: ChatDeps['files']; safety?: ChatDeps['safety']; sealedChats?: ChatDeps['sealedChats']; pullFetch?: ChatDeps['pullFetch'] } = {}): Harness {
  const history = opts.history ?? {};
  later.ms = 0;
  const api = fakeApi({
    me: vi.fn(async () => ok(me)),
    // A fresh copy each time, as a real server gives: the page changes what it is handed.
    conversations: vi.fn(async () => ok(structuredClone(opts.chats ?? []))),
    history: vi.fn(async (id: string) => ok({ messages: [...(history[id] ?? [])].reverse(), hasMore: opts.hasMore ?? false, lastSeq: opts.lastSeq?.[id] ?? Math.max(0, ...(history[id] ?? []).map((m) => m.seq)) })),
    ...(opts.api ?? {}),
  });
  let captured: LiveHandlers | null = null;
  const live = { start: vi.fn(), stop: vi.fn(), sync: vi.fn(), typing: vi.fn(), retryNow: vi.fn() };
  let popCallback: () => void = () => undefined;
  // Like the browser's history: the path is location.pathname (no #part), and going back fires the pop handler.
  const nav = {
    path: opts.path ?? '/',
    history: [opts.path ?? '/'],
    push: vi.fn((p: string) => { nav.history.push(p); nav.path = p.split('#')[0]!; }),
    replace: vi.fn((p: string) => { nav.history[nav.history.length - 1] = p; nav.path = p.split('#')[0]!; }),
    back: vi.fn(() => { nav.history.pop(); nav.path = (nav.history.at(-1) ?? '/').split('#')[0]!; popCallback(); }),
    pop: () => popCallback(),
  };
  const notes = vi.fn();
  const visible = { value: true };
  const coarse = { value: false };
  const go = vi.fn();
  let n = 0;
  const timers: Harness['timers'] = [];
  // The real storage, so two pages in one test share it as two tabs do.
  const outbox: Harness['outbox'] = {
    get items() { return outboxStore(me.gomId).load(); },
    set items(items) { if (items.length === 0) localStorage.removeItem(`gom-outbox:${me.gomId}`); else localStorage.setItem(`gom-outbox:${me.gomId}`, JSON.stringify(items)); },
  };
  if (!opts.secondTab) outbox.items = opts.outbox ?? [];
  const drafts = opts.drafts ?? new Map<string, string>();
  let busy: () => boolean = () => { throw new Error('not handed over'); };
  const deps: ChatDeps = {
    drafts: (gomId) => ({
      load: (c) => drafts.get(`${gomId}:${c}`) ?? '',
      save: (c, words) => { if (words === '') drafts.delete(`${gomId}:${c}`); else drafts.set(`${gomId}:${c}`, words); },
    }),
    holdReload: (check) => { busy = check; },
    ...(opts.pullFetch === undefined ? {} : { pullFetch: opts.pullFetch }),
    timer: {
      set: (fn, ms) => {
        const entry = { ms, live: true, fn: () => { if (!entry.live) return; entry.live = false; fn(); } };
        timers.push(entry);
        return timers.length;
      },
      clear: (id) => { const t = timers[id - 1]; if (t) t.live = false; },
    },
    outbox: outboxStore,
    live: (h) => { captured = h; return live as unknown as LiveControl; },
    nav: { path: () => nav.path, push: nav.push, replace: nav.replace, back: nav.back, onPop: (cb) => { popCallback = cb; } },
    now: () => new Date(NOW.getTime() + later.ms),
    newId: () => `${opts.secondTab ? 'second' : 'new'}-${++n}`,
    coarsePointer: () => coarse.value,
    visible: () => visible.value,
    clearNotifications: notes,
    ...(opts.pusher ? { pusher: opts.pusher } : {}),
    ...(opts.prepareVideo ? { prepareVideo: opts.prepareVideo } : {}),
    ...(opts.asSent ? { asSent: opts.asSent } : {}),
    ...(opts.recordVoice ? { recordVoice: opts.recordVoice } : {}),
    ...(opts.keyboardImages ? { keyboardImages: opts.keyboardImages } : {}),
    ...(opts.shares ? { shares: opts.shares } : {}),
    ...(opts.calls ? { calls: opts.calls } : {}),
    ...(opts.rooms ? { rooms: opts.rooms } : {}),
    ...(opts.viewing ? { viewing: opts.viewing } : {}),
    ...(opts.keysMissing === undefined ? {} : { keysMissing: opts.keysMissing }),
    ...(opts.desktop ? { desktop: opts.desktop } : {}),
    ...(opts.report ? { report: opts.report } : {}),
    ...(opts.encrypted ? { encrypted: true } : {}),
    ...(opts.files ? { files: opts.files } : {}),
    ...(opts.safety ? { safety: opts.safety } : {}),
    ...(opts.sealedChats ? { sealedChats: opts.sealedChats } : {}),
  };
  takenOffAfterTheTest(() => mountChat(root, api, go, deps));
  return { api, handlers: () => captured!, live, nav, go, visible, coarse, timers, outbox, notes, drafts, busy: () => busy() };
}
