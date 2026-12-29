import type { ChatEvent } from '../api.js';

/** A call's news (the server's Frames.Call*): it rings here, it was answered (with the answer), answered on another device, ended, their camera or screen went on or off, or a new offer or answer mid-call. */
export type CallFrame =
  | { kind: 'incoming'; id: string; c: string; from: { id: string; displayName: string }; video: boolean }
  | { kind: 'camera'; id: string; c: string; on: boolean }
  | { kind: 'screen'; id: string; c: string; on: boolean }
  | { kind: 'accepted'; id: string; c: string; sdp: string }
  | { kind: 'answered_elsewhere'; id: string; c: string }
  | { kind: 'ended'; id: string; c: string; outcome: string }
  | { kind: 'sdp'; id: string; c: string; type: 'offer' | 'answer'; sdp: string; rev: number };

/** The frame, if it is a call frame with every part it needs; anything else is null. */
export function callFrame(frame: Record<string, unknown>): CallFrame | null {
  const { kind, id, c } = frame;
  if (typeof id !== 'string' || typeof c !== 'string') return null;
  const from = frame['from'] as { id?: unknown; displayName?: unknown } | null | undefined;
  if (kind === 'incoming' && typeof from?.id === 'string' && typeof from.displayName === 'string') return { kind, id, c, from: { id: from.id, displayName: from.displayName }, video: frame['video'] === true };
  if ((kind === 'camera' || kind === 'screen') && typeof frame['on'] === 'boolean') return { kind, id, c, on: frame['on'] };
  if (kind === 'accepted' && typeof frame['sdp'] === 'string') return { kind, id, c, sdp: frame['sdp'] };
  if (kind === 'answered_elsewhere') return { kind, id, c };
  if (kind === 'ended' && typeof frame['outcome'] === 'string') return { kind, id, c, outcome: frame['outcome'] };
  if (kind === 'sdp' && (frame['type'] === 'offer' || frame['type'] === 'answer') && typeof frame['sdp'] === 'string' && typeof frame['rev'] === 'number')
    return { kind, id, c, type: frame['type'], sdp: frame['sdp'], rev: frame['rev'] };
  return null;
}

/** An audio room's news to this device: someone inside passes an offer or answer, or this device is no longer in. */
export type RoomFrame =
  | { kind: 'signal'; room: string; from: string; type: 'offer' | 'answer'; sdp: string; relayOnly: boolean }
  | { kind: 'over'; room: string; why: 'elsewhere' | 'out' };

/** The frame, if it is a room frame with every part it needs; anything else is null. */
export function roomFrame(frame: Record<string, unknown>): RoomFrame | null {
  const { t, r, from, type, sdp } = frame;
  if (typeof r !== 'string') return null;
  if (t === 'roomOver') return { kind: 'over', room: r, why: frame['why'] === 'elsewhere' ? 'elsewhere' : 'out' };
  if (t === 'room' && typeof from === 'string' && (type === 'offer' || type === 'answer') && typeof sdp === 'string')
    return { kind: 'signal', room: r, from, type, sdp, relayOnly: frame['relayOnly'] === true };
  return null;
}

/** The part of a WebSocket we use, so tests can stand in for it. */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface LiveHandlers {
  /** True once the server says it is ready; false when the connection is lost or could not be made. */
  state(connected: boolean): void;
  event(conversation: string, event: ChatEvent): void;
  /** A page of what was missed, in order. */
  events(conversation: string, events: ChatEvent[], hasMore: boolean): void;
  /** Your list of conversations changed (a group was made, you were added, someone left): load it again. */
  conversations(): void;
  /** Your friends or friend requests changed (someone asked, or accepted what you sent): ask for them again. */
  friends?(): void;
  /** The cards about the person's own account changed. */
  notices?(): void;
  /** Someone has now read up to this number (only sent if you and they both share your reading). */
  read(conversation: string, userId: string, seq: number): void;
  /** A member's device has this conversation up to this number. */
  delivered?(conversation: string, userId: string, seq: number): void;
  /** You have read this conversation up to this number, here or on another of your devices. */
  readElsewhere?(conversation: string, seq: number): void;
  /** A chat's keys moved a step. */
  keys?(conversation: string): void;
  /** The pinned messages of this conversation changed: ask for them again. */
  pins(conversation: string): void;
  /** Someone is typing here (only sent if you and they both share your reading); it lasts a few seconds unless another comes. */
  typing?(conversation: string, userId: string, name: string): void;
  /** You deleted this message for yourself, on another device: drop it here too. */
  hidden(conversation: string, message: string): void;
  /** You deleted this whole conversation for yourself, on another device, up to this number: drop what this page holds of it. */
  cleared(conversation: string, seq: number): void;
  /** The server turned away a request to catch up (too many too fast): ask again about this conversation in a moment. */
  slow(conversation: string): void;
  /** The session ended: stop trying and go to sign-in. */
  ended(): void;
  /** Another window took this one's place while it was being looked at: stop trying (or two windows would take turns forever). */
  replaced(): void;
  /** Whether nobody is looking at this page: displaced, it then comes back after a long wait instead of stopping. */
  away?(): boolean;
  /** Someone asked to join, or wrote to the owner (sent to the owner's pages only). */
  owner?(): void;
  /** The version of the pages the server hands out, told on every connect (after a deploy, the first reconnect tells the new one). */
  version?(version: string): void;
  /** The server no longer works with this page's code (closed with 4426): stop trying, the page must reload. */
  tooOld?(): void;
  /** A voice call's news, on a page that takes calls. */
  call?(frame: CallFrame): void;
  /** Who is in this group's audio rooms, or which rooms it has, changed: ask again. */
  rooms?(group: string): void;
  room?(frame: RoomFrame): void;
}

export interface LiveControl {
  start(): void;
  stop(): void;
  /** Ask for the events after this sequence number. Only while connected. */
  sync(conversation: string, after: number): void;
  /** Tell the others in this conversation that you are typing. Only while connected; a hint, so nothing comes back. */
  typing(conversation: string): void;
  /** Try now instead of waiting: the network came back, or the page was shown again. */
  retryNow(): void;
}

export interface LiveDeps {
  socket(url: string): SocketLike;
  /** Milliseconds, any steady clock. */
  now(): number;
  /** Calls fn every `ms` until the returned function is called. */
  interval(fn: () => void, ms: number): () => void;
  timer: { set(fn: () => void, ms: number): number; clear(id: number): void };
  random(): number;
}

const realDeps: LiveDeps = {
  socket: (url) => new WebSocket(url) as unknown as SocketLike,
  now: () => Date.now(),
  interval: (fn, ms) => { const id = window.setInterval(fn, ms); return () => window.clearInterval(id); },
  timer: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
  random: () => Math.random(),
};

const MAX_WAIT_MS = 30_000;
/** How long a displaced page nobody is looking at waits: long enough that devices do not take turns at each other's places. */
const DISPLACED_WAIT_MS = 5 * 60_000;
/** The server sends "still here" every 25 s. This long with nothing at all means the line is dead even if the browser does not know it. */
const SILENT_MS = 60_000;
/** How often the page checks for that. */
const WATCH_EVERY_MS = 15_000;
/** When the tab is shown again or the network returns, silence this long already proves the connection is gone (two beats missed). */
const STALE_ON_RETURN_MS = 35_000;

export function createLive(url: string, handlers: LiveHandlers, deps: LiveDeps = realDeps): LiveControl {
  let socket: SocketLike | null = null;
  let ready = false;
  let attempt = 0;
  let timer: number | null = null;
  let stopped = true;
  let lastFrameAt = 0;
  let stopWatching: (() => void) | null = null;

  /** Lets go of a connection the browser still calls open, and comes back at once: nothing arrives on it. */
  function abandon(): void {
    const s = socket;
    if (s === null) return;
    socket = null;
    ready = false;
    s.onclose = null;
    s.onmessage = null;
    try { s.close(); } catch { /* it is gone either way */ }
    handlers.state(false);
    if (!stopped) connect();
  }

  function connect(): void {
    const s = deps.socket(url);
    socket = s;
    ready = false;
    lastFrameAt = deps.now();
    stopWatching ??= deps.interval(() => { if (socket !== null && deps.now() - lastFrameAt > SILENT_MS) abandon(); }, WATCH_EVERY_MS);
    s.onmessage = (e) => {
      if (socket !== s) return;
      lastFrameAt = deps.now();
      let frame: { t?: unknown; v?: unknown; c?: unknown; u?: unknown; n?: unknown; seq?: unknown; event?: unknown; events?: unknown; hasMore?: unknown; m?: unknown; error?: unknown };
      try { frame = JSON.parse(e.data) as typeof frame; } catch { return; }
      if (typeof frame !== 'object' || frame === null) return;
      if (frame.t === 'ready') { ready = true; attempt = 0; handlers.state(true); if (typeof frame.v === 'string') handlers.version?.(frame.v); }
      else if (frame.t === 'event' && typeof frame.c === 'string') handlers.event(frame.c, frame.event as ChatEvent);
      else if (frame.t === 'conversations') handlers.conversations();
      else if (frame.t === 'friends') handlers.friends?.();
      else if (frame.t === 'notices') handlers.notices?.();
      else if (frame.t === 'owner') handlers.owner?.();
      else if (frame.t === 'read' && typeof frame.c === 'string' && typeof frame.u === 'string' && typeof frame.seq === 'number') handlers.read(frame.c, frame.u, frame.seq);
      else if (frame.t === 'delivered' && typeof frame.c === 'string' && typeof frame.u === 'string' && typeof frame.seq === 'number') handlers.delivered?.(frame.c, frame.u, frame.seq);
      else if (frame.t === 'readMine' && typeof frame.c === 'string' && typeof frame.seq === 'number') handlers.readElsewhere?.(frame.c, frame.seq);
      else if (frame.t === 'pins' && typeof frame.c === 'string') handlers.pins(frame.c);
      else if (frame.t === 'keys' && typeof frame.c === 'string') handlers.keys?.(frame.c);
      else if (frame.t === 'typing' && typeof frame.c === 'string' && typeof frame.u === 'string' && typeof frame.n === 'string') handlers.typing?.(frame.c, frame.u, frame.n);
      else if (frame.t === 'hidden' && typeof frame.c === 'string' && typeof frame.m === 'string') handlers.hidden(frame.c, frame.m);
      else if (frame.t === 'cleared' && typeof frame.c === 'string' && typeof frame.seq === 'number') handlers.cleared(frame.c, frame.seq);
      else if (frame.t === 'error' && frame.error === 'slow_down' && typeof frame.c === 'string') handlers.slow(frame.c);
      else if (frame.t === 'events' && typeof frame.c === 'string' && Array.isArray(frame.events)) handlers.events(frame.c, frame.events as ChatEvent[], frame.hasMore === true);
      else if (frame.t === 'rooms' && typeof frame.c === 'string') handlers.rooms?.(frame.c);
      else if (frame.t === 'room' || frame.t === 'roomOver') { const room = roomFrame(frame as Record<string, unknown>); if (room !== null) handlers.room?.(room); }
      else if (frame.t === 'call') { const call = callFrame(frame as Record<string, unknown>); if (call !== null) handlers.call?.(call); }
    };
    s.onclose = (e) => {
      if (socket !== s) return;
      socket = null;
      ready = false;
      handlers.state(false);
      if (stopped) return;
      if (e.code === 4401) { stopped = true; handlers.ended(); return; }
      const displaced = e.code === 1008;
      if (displaced && handlers.away?.() !== true) { stopped = true; handlers.replaced(); return; }
      if (e.code === 4426) { stopped = true; handlers.tooOld?.(); return; }
      // Wait 1 s, 2 s, 4 s ... up to 30 s, with a random share taken off so devices do not all come back together.
      const wait = displaced ? DISPLACED_WAIT_MS * (0.5 + deps.random() * 0.5) : Math.min(MAX_WAIT_MS, 1000 * 2 ** attempt) * (0.5 + deps.random() * 0.5);
      if (!displaced) attempt++;
      timer = deps.timer.set(() => { timer = null; connect(); }, wait);
    };
  }

  return {
    start() { stopped = false; if (socket === null && timer === null) connect(); },
    stop() {
      stopped = true;
      if (timer !== null) { deps.timer.clear(timer); timer = null; }
      const s = socket;
      socket = null;
      stopWatching?.();
      stopWatching = null;
      s?.close();
    },
    sync(conversation, after) { if (ready && socket) socket.send(JSON.stringify({ t: 'sync', c: conversation, after })); },
    typing(conversation) { if (ready && socket) socket.send(JSON.stringify({ t: 'typing', c: conversation })); },
    retryNow() {
      if (stopped) return;
      // The browser still calls it open, but nothing has come for a while: it is not.
      if (socket !== null) { if (deps.now() - lastFrameAt > STALE_ON_RETURN_MS) abandon(); return; }
      if (timer !== null) { deps.timer.clear(timer); timer = null; }
      connect();
    },
  };
}
