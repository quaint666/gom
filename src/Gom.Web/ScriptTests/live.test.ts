import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLive, type LiveDeps, type LiveHandlers, type SocketLike } from '../Scripts/chat/live.js';

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  isOpen = false;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
  get open() { return this.isOpen; }
  // test controls
  accept() { this.isOpen = true; this.onopen?.(); }
  say(frame: unknown) { this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) }); }
  drop(code = 1006) { this.isOpen = false; this.onclose?.({ code }); }
}

let timers: { id: number; ms: number; fn: () => void }[];
let nextTimer: number;
let clock = 0;
let watchers: { fn: () => void; ms: number; live: boolean }[] = [];
/** Moves the clock and runs the page's silence check once, as its timer would. */
const tickWatch = (afterMs: number) => { clock += afterMs; for (const w of watchers) if (w.live) w.fn(); };
const deps = (random = 1): LiveDeps => ({
  socket: (url) => new FakeSocket(url),
  now: () => clock,
  interval: (fn, ms) => { const w = { fn, ms, live: true }; watchers.push(w); return () => { w.live = false; }; },
  timer: {
    set: (fn, ms) => { const id = ++nextTimer; timers.push({ id, ms, fn }); return id; },
    clear: (id) => { timers = timers.filter((t) => t.id !== id); },
  },
  random: () => random,
});

function handlers(): LiveHandlers & { [K in keyof LiveHandlers]: ReturnType<typeof vi.fn> } {
  return { state: vi.fn(), event: vi.fn(), events: vi.fn(), conversations: vi.fn(), friends: vi.fn(), read: vi.fn(), pins: vi.fn(), hidden: vi.fn(), cleared: vi.fn(), ended: vi.fn(), replaced: vi.fn(), slow: vi.fn(), typing: vi.fn() } as never;
}
const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;
const fireTimer = () => { const t = timers.shift()!; t.fn(); };

beforeEach(() => { FakeSocket.all = []; timers = []; nextTimer = 0; clock = 0; watchers = []; });

describe('live socket', () => {
  it('DLV-6: connects, and is "connected" only once the server says ready', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    expect(last().url).toBe('ws://x/ws');
    last().accept();
    expect(h.state).not.toHaveBeenCalledWith(true);
    last().say({ t: 'ready' });
    expect(h.state).toHaveBeenLastCalledWith(true);
  });

  it('DLV-8: stops trying when the server says the page is too old (4426), and tells the page', () => {
    const h = { ...handlers(), tooOld: vi.fn() };
    createLive('ws://x/ws', h, deps()).start();
    last().accept();
    last().drop(4426);
    expect(h.tooOld).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(0);
  });

  it('PLT-6: passes on the version the server names when ready, and nothing when it names none', () => {
    const h = { ...handlers(), version: vi.fn() };
    createLive('ws://x/ws', h, deps()).start();
    last().accept();
    last().say({ t: 'ready', v: null });
    expect(h.version).not.toHaveBeenCalled();
    last().drop();
    fireTimer();
    last().accept();
    last().say({ t: 'ready', v: 'bf066b7453' });
    expect(h.version).toHaveBeenCalledWith('bf066b7453');
  });

  it('DLV-7: tells the page which catch-up was turned away as too fast, and ignores other error frames', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'error', c: 'c1', error: 'slow_down' });
    expect(h.slow).toHaveBeenCalledTimes(1);
    expect(h.slow).toHaveBeenCalledWith('c1');
    last().say({ t: 'error', c: 'c1', error: 'not_found' });     // another kind of answer
    last().say({ t: 'error', error: 'slow_down' });               // no conversation named: nothing to ask again
    last().say({ t: 'error', c: 7, error: 'slow_down' });
    expect(h.slow).toHaveBeenCalledTimes(1);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('passes live events and sync pages on, and ignores rubbish', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    const event = { seq: 1, kind: 'created', message: { id: 'm' } };

    last().say({ t: 'event', c: 'c1', event });
    last().say({ t: 'events', c: 'c1', events: [event], hasMore: true });
    last().say('not json'); last().say({ t: 'mystery' }); last().say({ t: 'error', error: 'not_found' }); last().say('[]');

    expect(h.event).toHaveBeenCalledOnce();
    expect(h.event).toHaveBeenCalledWith('c1', event);
    expect(h.events).toHaveBeenCalledOnce();
    expect(h.events).toHaveBeenCalledWith('c1', [event], true);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page how far someone has read', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'read', c: 'c1', u: 'u-lan', seq: 7 });
    last().say({ t: 'read', c: 'c1', u: 5, seq: 3 });            // not well formed: ignored
    last().say({ t: 'read', c: 'c1', u: 'u-lan', seq: 'x' });
    expect(h.read).toHaveBeenCalledOnce();
    expect(h.read).toHaveBeenCalledWith('c1', 'u-lan', 7);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page which message you deleted for yourself on another device', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'hidden', c: 'c1', m: 'msg-9' });
    last().say({ t: 'hidden', c: 'c1', m: 7 });          // not well formed: ignored
    last().say({ t: 'hidden', m: 'msg-9' });
    expect(h.hidden).toHaveBeenCalledOnce();
    expect(h.hidden).toHaveBeenCalledWith('c1', 'msg-9');
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page which conversation you deleted for yourself on another device, and up to where', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'cleared', c: 'c1', seq: 12 });
    last().say({ t: 'cleared', c: 'c1', seq: '12' });     // not well formed: ignored
    last().say({ t: 'cleared', seq: 12 });
    expect(h.cleared).toHaveBeenCalledOnce();
    expect(h.cleared).toHaveBeenCalledWith('c1', 12);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page when its list of conversations changed', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'conversations' });
    expect(h.conversations).toHaveBeenCalledOnce();
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page when its friends or friend requests changed', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'friends' });
    expect(h.friends).toHaveBeenCalledOnce();
    expect(h.conversations).not.toHaveBeenCalled();
  });

  // no requirement: a socket the page gave up may still deliver
  it('what still comes on a socket the page has stopped is ignored', () => {
    const h = handlers();
    const live = createLive('ws://x/ws', h, deps());
    live.start();
    const old = last();
    live.stop();
    old.say({ t: 'friends' });
    old.say({ t: 'conversations' });
    expect(h.friends).not.toHaveBeenCalled();
    expect(h.conversations).not.toHaveBeenCalled();
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('asks for what it missed with a sync frame, only while open', () => {
    const live = createLive('ws://x/ws', handlers(), deps());
    live.start();
    live.sync('c1', 5);
    expect(last().sent).toEqual([]);
    last().accept(); last().say({ t: 'ready' });
    live.sync('c1', 5);
    expect(last().sent.map((s) => JSON.parse(s))).toEqual([{ t: 'sync', c: 'c1', after: 5 }]);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page who is typing where, and ignores a typing frame that lacks a part', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'typing', c: 'c1', u: 'u1', n: 'Bảo' });
    last().say({ t: 'typing', c: 'c1', u: 'u1' });
    last().say({ t: 'typing', u: 'u1', n: 'Bảo' });
    last().say({ t: 'typing', c: 'c1', u: 5, n: 'Bảo' });
    expect(h.typing).toHaveBeenCalledTimes(1);
    expect(h.typing).toHaveBeenCalledWith('c1', 'u1', 'Bảo');
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('says that you are typing with a typing frame, only while open', () => {
    const live = createLive('ws://x/ws', handlers(), deps());
    live.start();
    live.typing('c1');
    expect(last().sent).toEqual([]);
    last().accept(); last().say({ t: 'ready' });
    live.typing('c1');
    expect(last().sent.map((s) => JSON.parse(s))).toEqual([{ t: 'typing', c: 'c1' }]);
  });

  it('DLV-6: reconnects after a drop, waiting longer each time, and starts again once ready', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps(1)).start();
    last().accept(); last().say({ t: 'ready' });
    last().drop();
    expect(h.state).toHaveBeenLastCalledWith(false);
    expect(timers.map((t) => t.ms)).toEqual([1000]);

    fireTimer(); last().drop();               // never got ready
    expect(timers.map((t) => t.ms)).toEqual([2000]);
    fireTimer(); last().drop();
    expect(timers.map((t) => t.ms)).toEqual([4000]);

    fireTimer(); last().accept(); last().say({ t: 'ready' }); last().drop();
    expect(timers.map((t) => t.ms)).toEqual([1000]);   // a good connection resets the wait
    expect(FakeSocket.all).toHaveLength(4);
  });

  it('DLV-6: never waits more than thirty seconds, and spreads the wait so devices do not all return together', () => {
    createLive('ws://x/ws', handlers(), deps(1)).start();
    for (let i = 0; i < 12; i++) { last().drop(); fireTimer(); }
    last().drop();
    expect(timers[0]!.ms).toBe(30_000);

    FakeSocket.all = []; timers = [];
    createLive('ws://x/ws', handlers(), deps(0)).start();
    last().drop();
    expect(timers[0]!.ms).toBe(500);   // half of the first wait at the lowest roll
  });

  it('DLV-4: does not reconnect when the session has ended, and says so', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().drop(4401);
    expect(h.ended).toHaveBeenCalledOnce();
    expect(timers).toEqual([]);
  });

  it('DLV-4: does not reconnect when another window took the place, and says so', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().drop(1008);
    expect(h.replaced).toHaveBeenCalledOnce();
    expect(timers).toEqual([]);
  });

  it('DLV-4: a page nobody is looking at, displaced, tries again after some minutes and not before', () => {
    const h = { ...handlers(), away: () => true };
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().drop(1008);
    expect(h.replaced).not.toHaveBeenCalled();
    expect(timers.map((t) => t.ms)).toEqual([5 * 60_000]);
    fireTimer();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('DLV-4: a displaced page tries at once when it is looked at', () => {
    const h = { ...handlers(), away: () => true };
    const live = createLive('ws://x/ws', h, deps());
    live.start();
    last().accept(); last().say({ t: 'ready' });
    last().drop(1008);
    live.retryNow();
    expect(FakeSocket.all).toHaveLength(2);
    expect(timers).toEqual([]);
  });

  it('PLT-35: passes on that there is news for the owner', () => {
    const h = { ...handlers(), owner: vi.fn() };
    createLive('ws://x/ws', h, deps()).start();
    last().accept();
    last().say({ t: 'owner' });
    expect(h.owner).toHaveBeenCalledOnce();
  });

  it('DLV-6: ignores a late second close from a socket it already gave up on', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    const old = last();
    old.drop();
    fireTimer();
    expect(FakeSocket.all).toHaveLength(2);
    h.state.mockClear();

    old.drop();   // the old one reports again, after the new one exists

    expect(h.state).not.toHaveBeenCalled();
    expect(timers).toEqual([]);
  });

  it('DLV-3: reconnects after a "too slow" close (1013)', () => {
    createLive('ws://x/ws', handlers(), deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().drop(1013);
    expect(timers).toHaveLength(1);
  });

  // no requirement: a timer or listener cleaned up
  it('stop closes the socket and cancels any pending reconnect', () => {
    const live = createLive('ws://x/ws', handlers(), deps());
    live.start();
    const first = last();
    first.accept(); first.say({ t: 'ready' }); first.drop();
    expect(timers).toHaveLength(1);
    live.stop();
    expect(timers).toEqual([]);
    const again = createLive('ws://x/ws', handlers(), deps());
    again.start(); const second = last(); again.stop();
    expect(second.closed).toBe(true);
    second.drop();
    expect(timers).toEqual([]);
  });

  it('DLV-6: retryNow connects at once instead of waiting, but not when already connected or connecting', () => {
    const live = createLive('ws://x/ws', handlers(), deps());
    live.start(); last().accept(); last().say({ t: 'ready' });
    live.retryNow();
    expect(FakeSocket.all).toHaveLength(1);
    last().drop();
    expect(timers).toHaveLength(1);
    live.retryNow();
    expect(timers).toEqual([]);
    expect(FakeSocket.all).toHaveLength(2);
    live.retryNow();
    expect(FakeSocket.all).toHaveLength(2);   // still connecting
  });

  it('PLT-5: reports "not connected" when the first attempt fails, so a banner can show', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().drop();
    expect(h.state).toHaveBeenCalledWith(false);
  });
});

describe('live socket: pinned messages', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('tells the page which conversation has new pins, and ignores a frame without one', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'pins', c: 'c1' });
    last().say({ t: 'pins' });
    last().say({ t: 'pins', c: 5 });
    expect(h.pins).toHaveBeenCalledOnce();
    expect(h.pins).toHaveBeenCalledWith('c1');
  });
});

describe('live socket: a chat’s keys', () => {
  it('E2E-83: tells the page which conversation’s keys moved a step', () => {
    const h = { ...handlers(), keys: vi.fn() };
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    last().say({ t: 'keys', c: 'c1' });
    last().say({ t: 'keys' });
    expect(h.keys.mock.calls).toEqual([['c1']]);
  });
});

describe('live socket: voice calls', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('hands each call frame on with its parts, and drops one missing a part', () => {
    const h = { ...handlers(), call: vi.fn() };
    createLive('ws://x/ws', h, deps()).start();
    last().accept(); last().say({ t: 'ready' });
    const from = { id: 'u-mom', displayName: 'Mẹ' };
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'incoming', from });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'accepted', sdp: 'v=0' });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'answered_elsewhere' });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'ended', outcome: 'missed' });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'sdp', type: 'offer', sdp: 'v=0', rev: 2 });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'incoming' });                 // no caller
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'incoming', from: { id: 5 } });  // a caller without a name
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'accepted' });                 // no answer
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'sdp', type: 'x', sdp: 'v=0', rev: 2 });
    last().say({ t: 'call', c: 'c1', kind: 'ended', outcome: 'missed' });          // no id
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'other' });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'screen', on: true });
    last().say({ t: 'call', id: 'k', c: 'c1', kind: 'screen' });                   // neither on nor off
    expect(h.call.mock.calls.map((c) => c[0])).toEqual([
      { kind: 'incoming', id: 'k', c: 'c1', from, video: false },
      { kind: 'accepted', id: 'k', c: 'c1', sdp: 'v=0' },
      { kind: 'answered_elsewhere', id: 'k', c: 'c1' },
      { kind: 'ended', id: 'k', c: 'c1', outcome: 'missed' },
      { kind: 'sdp', id: 'k', c: 'c1', type: 'offer', sdp: 'v=0', rev: 2 },
      { kind: 'screen', id: 'k', c: 'c1', on: true },
    ]);
  });
});

describe('live socket: a connection that has gone silent', () => {
  const up = () => {
    const h = handlers();
    const live = createLive('ws://x/ws', h, deps());
    live.start();
    last().accept(); last().say({ t: 'ready' });
    return { h, live };
  };

  it('DLV-6: keeps a connection that keeps hearing from the server, even if the frames are only heartbeats', () => {
    const { h } = up();
    for (let i = 0; i < 6; i++) { tickWatch(25_000); last().say({ t: 'hb' }); }
    expect(FakeSocket.all).toHaveLength(1);
    expect(h.state).not.toHaveBeenCalledWith(false);
  });

  it('DLV-6: lets go of a connection that has been silent for over a minute, and reconnects at once', () => {
    const { h } = up();
    const old = last();
    tickWatch(61_000);
    expect(h.state).toHaveBeenLastCalledWith(false);
    expect(old.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(2);
    expect(last()).not.toBe(old);
  });

  it('DLV-6: does not let go of one that has been quiet for less than that', () => {
    up();
    tickWatch(59_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('DLV-6: gives up on a connection that never says "ready" either', () => {
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept();
    tickWatch(61_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('DLV-6: ignores what a let-go connection says or does afterwards', () => {
    const { h } = up();
    const old = last();
    tickWatch(61_000);
    const states = h.state.mock.calls.length;
    old.say({ t: 'conversations' });
    old.drop(1006);
    expect(h.conversations).not.toHaveBeenCalled();
    expect(h.state.mock.calls.length).toBe(states);
    expect(timers).toHaveLength(0);   // no second reconnect was scheduled
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('DLV-6: on return to the tab, replaces a connection that has been silent for over 35 s', () => {
    const { live } = up();
    clock += 36_000;
    live.retryNow();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('DLV-6: on return to the tab, leaves a connection that was heard from a moment ago', () => {
    const { live } = up();
    clock += 20_000;
    live.retryNow();
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('DLV-6: stops watching when stopped', () => {
    const { live } = up();
    live.stop();
    tickWatch(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(watchers.every((w) => !w.live)).toBe(true);   // the timer itself is gone, not just idle
  });

  it('DLV-6: counts silence from the moment of connecting, not from the start of the page', () => {
    clock = 500_000;
    const h = handlers();
    createLive('ws://x/ws', h, deps()).start();
    last().accept();   // still waiting for "ready": nothing has been heard yet, so only the moment of connecting can count from
    tickWatch(30_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('DLV-6: starts counting again from the new connection', () => {
    up();
    tickWatch(61_000);
    last().accept(); last().say({ t: 'ready' });
    tickWatch(30_000);
    expect(FakeSocket.all).toHaveLength(2);
  });
});
