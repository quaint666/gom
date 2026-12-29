import { render, type VNode } from 'preact';
import type { Api, AudioRoom, RoomPerson } from '../api.js';
import { GATHER_MS, RENEW_BEFORE_S, type PeerLike } from '../calls/call.js';
import type { RoomFrame } from '../chat/live.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import * as icons from '../view/icons.js';
import { Avatar } from '../view/ui.js';
import type { Meter } from './talking.js';

/**
 * Audio rooms in the page (docs/threads-and-rooms.md): which rooms a group has and who is in them, and being in one. Everyone inside
 * connects to everyone else; the one joining offers to each already there, and the server only passes offers and answers on. Each
 * carries every address (no trickle ICE), as a call's do.
 */

export type RoomApi = Pick<Api, 'rooms' | 'blocks' | 'joinRoom' | 'leaveRoom' | 'roomAlive' | 'roomRelay' | 'roomSignal' | 'roomMuted'>;

export interface RoomDeps {
  api: RoomApi;
  /** Where the room's screen and bar are drawn (an element of its own, over the page). */
  host: HTMLElement;
  peer(config: RTCConfiguration): PeerLike;
  mic(): Promise<MediaStream>;
  /** One person's sound: played while there is a stream. */
  player(): { play(stream: MediaStream | null): void };
  meter(stream: MediaStream): Meter;
  /** A one-to-one call is on: a room is not joined meanwhile (THR-19). */
  inCall(): boolean;
  guardLeaving(on: boolean): void;
  phone(): boolean;
  timer: { set(fn: () => void, ms: number): number; clear(id: number): void };
}

export interface Me { name: string; avatar?: string | null }

export interface Rooms {
  /** The group's rooms as last heard; undefined before they are asked for. */
  of(group: string): AudioRoom[] | undefined;
  load(group: string): Promise<void>;
  /** The server says they changed. */
  changed(group: string): void;
  /** Goes into the room, or shows it again when already in it. `under`: the group's name; `me`: whose own picture to draw. */
  join(group: string, under: string, room: { id: string; name: string }, me?: Me): Promise<void>;
  /** The room this page is in, or null. */
  here(): string | null;
  frame(frame: RoomFrame): void;
  /** The socket came back. */
  resync(): void;
  busy(): boolean;
  /** The page is closing. */
  leaving(): void;
  /** Called when a group's rooms were heard again. */
  subscribe(fn: () => void): void;
}

/** A connection that is not up this long after its offer is offered again (the offer or its answer may have been lost). */
export const ROOM_RETRY_MS = 8000;
/** How often the page looks at who is talking. */
export const TALK_EVERY_MS = 200;

interface Peer {
  id: string;
  name: string;
  avatar: string | null | undefined;
  muted: boolean;
  pc: PeerLike;
  player: ReturnType<RoomDeps['player']>;
  meter: Meter | null;
  talking: boolean;
  /** This side makes the offers. */
  mine: boolean;
  relayOnly: boolean;
  /** Their certificate's mark: another one is them joining again, on a new connection. */
  mark: string | null;
  retry: number | null;
  /** The offers and answers, taken one after another. */
  queue: Promise<void>;
  /** When it was made, against the asking for the list: an older list does not take out a newer person. */
  born: number;
}

interface In {
  room: string;
  group: string;
  name: string;
  under: string;
  me: Me;
  muted: boolean;
  minimised: boolean;
  /** Why it is over, on the screen until closed; null while in. */
  problem: string | null;
  stream: MediaStream | null;
  meter: Meter | null;
  talking: boolean;
  /** Null until the server has let us in; frames wait till then. */
  ice: RTCIceServer[] | null;
  waiting: RoomFrame[];
  peers: Map<string, Peer>;
  blocked: Set<string>;
  timers: number[];
}

const fingerprint = (sdp: string): string | null => /^a=fingerprint:(.+)$/m.exec(sdp)?.[1]?.trim() ?? null;

export function createRooms(deps: RoomDeps): Rooms {
  let cur: In | null = null;
  const lists = new Map<string, AudioRoom[]>();
  const listeners: Array<() => void> = [];
  let asked = 0;

  const live = (c: In | null): c is In => c !== null && c === cur && c.problem === null;

  function draw(): void {
    render(cur === null ? null : cur.minimised ? bar(cur) : screen(cur), deps.host);
  }

  function every(c: In, fn: () => void, ms: number): void {
    const at = c.timers.push(0) - 1;
    const tick = () => { if (!live(c)) return; fn(); c.timers[at] = deps.timer.set(tick, ms); };
    c.timers[at] = deps.timer.set(tick, ms);
  }

  function drop(p: Peer): void {
    if (p.retry !== null) deps.timer.clear(p.retry);
    p.retry = null;
    p.pc.close();
    p.player.play(null);
    p.meter?.close();
  }

  function release(c: In): void {
    for (const t of c.timers) deps.timer.clear(t);
    c.timers = [];
    for (const p of c.peers.values()) drop(p);
    c.peers.clear();
    c.meter?.close();
    c.meter = null;
    for (const track of c.stream?.getTracks() ?? []) track.stop();
    c.stream = null;
    deps.guardLeaving(false);
  }

  /** Out of the room: with words, they stay on the screen until closed. */
  function end(c: In, words: string | null): void {
    if (c !== cur) return;
    release(c);
    if (words === null) cur = null;
    else { c.problem = words; c.minimised = false; }
    draw();
  }

  function leave(c: In): void {
    if (c !== cur) return;
    const joined = c.ice !== null;
    end(c, null);
    if (joined) void deps.api.leaveRoom(c.room);
  }

  function gathered(pc: PeerLike, again: boolean): Promise<string> {
    return new Promise((resolve) => {
      const done = () => { pc.onicegatheringstatechange = null; deps.timer.clear(t); resolve(pc.localDescription?.sdp ?? ''); };
      const t = deps.timer.set(done, GATHER_MS);
      if (!again && pc.iceGatheringState === 'complete') { done(); return; }
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') done(); };
    });
  }

  const mine = (c: In, p: Peer): boolean => live(c) && c.peers.get(p.id) === p;

  function peer(c: In, id: string, who: RoomPerson | undefined, relayOnly: boolean, offers: boolean): Peer {
    const pc = deps.peer({ iceServers: c.ice!, iceTransportPolicy: relayOnly ? 'relay' : 'all' });
    const p: Peer = {
      id, name: who?.displayName ?? '', avatar: who?.avatar, muted: who?.muted ?? false, pc, player: deps.player(), meter: null, talking: false,
      mine: offers, relayOnly, mark: null, retry: null, queue: Promise.resolve(), born: asked,
    };
    c.peers.set(id, p);
    for (const track of c.stream!.getAudioTracks()) pc.addTrack(track, c.stream!);
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (!mine(c, p) || stream === undefined) return;
      p.player.play(stream);
      p.meter?.close();
      p.meter = deps.meter(stream);
    };
    pc.onconnectionstatechange = () => { if (mine(c, p)) draw(); };
    return p;
  }

  const then = (p: Peer, step: () => Promise<void>): void => { p.queue = p.queue.then(step).catch(() => undefined); };

  /** Offers, and offers again (with a new gathering) until the connection is up. */
  function offer(c: In, p: Peer, again = false): void {
    if (p.retry !== null) deps.timer.clear(p.retry);
    p.retry = deps.timer.set(() => {
      p.retry = null;
      if (!mine(c, p)) return;
      if (p.pc.connectionState === 'connected') { p.retry = deps.timer.set(() => watch(c, p), ROOM_RETRY_MS); return; }
      offer(c, p, true);
    }, ROOM_RETRY_MS);
    then(p, async () => {
      if (!mine(c, p)) return;
      await p.pc.setLocalDescription(await p.pc.createOffer(again ? { iceRestart: true } : undefined));
      const sdp = await gathered(p.pc, again);
      if (mine(c, p)) await deps.api.roomSignal(c.room, p.id, 'offer', sdp);
    });
  }

  /** A connection that was up is looked at now and then: down, it is offered again. */
  function watch(c: In, p: Peer): void {
    p.retry = null;
    if (!mine(c, p)) return;
    if (p.pc.connectionState === 'connected') p.retry = deps.timer.set(() => watch(c, p), ROOM_RETRY_MS);
    else offer(c, p, true);
  }

  function signal(c: In, f: RoomFrame & { kind: 'signal' }): void {
    let p = c.peers.get(f.from);
    if (f.type === 'answer') {
      if (p === undefined || !p.mine) return;
      const known = p;
      then(known, async () => {
        if (!mine(c, known) || known.pc.signalingState !== 'have-local-offer') return;
        known.mark = fingerprint(f.sdp);
        await known.pc.setRemoteDescription({ type: 'answer', sdp: f.sdp });
      });
      return;
    }
    const mark = fingerprint(f.sdp);
    // An offer from someone we offer to, or with another certificate, is them coming in again: their old connection is of no use.
    if (p !== undefined && (p.mine || (p.mark !== null && p.mark !== mark))) { drop(p); c.peers.delete(f.from); p = undefined; }
    const known = lists.get(c.group)?.find((r) => r.id === c.room)?.people.find((x) => x.id === f.from);
    const them = p ?? peer(c, f.from, known, f.relayOnly, false);
    them.mark = mark;
    then(them, async () => {
      if (!mine(c, them)) return;
      await them.pc.setRemoteDescription({ type: 'offer', sdp: f.sdp });
      await them.pc.setLocalDescription(await them.pc.createAnswer());
      const sdp = await gathered(them.pc, true);
      if (mine(c, them)) await deps.api.roomSignal(c.room, them.id, 'answer', sdp);
    });
    draw();
    if (known === undefined) void load(c.group);
  }

  /** Names, pictures and muted microphones as the server has them; whoever is no longer listed is let go. */
  function heard(c: In, group: string, at: number): void {
    if (c.group !== group) return;
    const room = lists.get(group)?.find((r) => r.id === c.room);
    if (room === undefined) return;
    c.name = room.name;
    for (const p of c.peers.values()) {
      const who = room.people.find((x) => x.id === p.id);
      if (who !== undefined) { p.name = who.displayName; p.avatar = who.avatar; p.muted = who.muted; }
      else if (p.born < at) { drop(p); c.peers.delete(p.id); }
    }
    draw();
  }

  async function load(group: string): Promise<void> {
    const at = ++asked;
    const result = await deps.api.rooms(group);
    if (!result.ok) return;
    lists.set(group, result.data.rooms);
    if (live(cur)) heard(cur, group, at);
    for (const f of listeners) f();
  }

  function look(c: In): void {
    let changed = false;
    const set = (was: boolean, is: boolean) => { if (was !== is) changed = true; return is; };
    c.talking = set(c.talking, !c.muted && (c.meter?.loud() ?? false));
    for (const p of c.peers.values()) p.talking = set(p.talking, !p.muted && (p.meter?.loud() ?? false));
    if (changed) draw();
  }

  function keep(c: In, seconds: number): void {
    every(c, () => {
      void deps.api.roomAlive(c.room).then((r) => { if (!r.ok && r.error === 'not_in_room' && live(c)) end(c, errorText(r)); });
    }, Math.max(1, seconds) * 1000);
  }

  /** Fresh relay logins before the old ones run out, then every connection this side offers on is made again with them. */
  function renewLater(c: In, seconds: number): void {
    const wait = Math.max(seconds / 2, seconds - RENEW_BEFORE_S) * 1000;
    c.timers.push(deps.timer.set(() => void (async () => {
      const servers = await deps.api.roomRelay(c.room);
      if (!live(c)) return;
      if (!servers.ok) { renewLater(c, RENEW_BEFORE_S / 5); return; }
      c.ice = servers.data.iceServers;
      for (const p of c.peers.values()) {
        p.pc.setConfiguration({ iceServers: c.ice, iceTransportPolicy: p.relayOnly ? 'relay' : 'all' });
        if (p.mine) offer(c, p, true);
      }
      renewLater(c, servers.data.seconds);
    })(), wait));
  }

  async function join(group: string, under: string, room: { id: string; name: string }, me: Me = { name: say.common.you }): Promise<void> {
    if (live(cur) && cur.room === room.id) { minimise(cur, false); return; }
    if (cur !== null) leave(cur);   // said here, so a second room that will not have us does not leave us listed in the first
    const c: In = {
      room: room.id, group, name: room.name, under, me, muted: false, minimised: false, problem: null, stream: null, meter: null,
      talking: false, ice: null, waiting: [], peers: new Map(), blocked: new Set(), timers: [],
    };
    cur = c;
    if (deps.inCall()) { end(c, say.errors.inCall); return; }
    draw();
    deps.host.querySelector<HTMLElement>('[data-room-first]')?.focus();
    let stream: MediaStream;
    try { stream = await deps.mic(); } catch { end(c, say.rooms.needMic); return; }
    if (!live(c)) { for (const t of stream.getTracks()) t.stop(); return; }
    c.stream = stream;
    c.meter = deps.meter(stream);
    deps.guardLeaving(true);
    const [joined, blocks] = await Promise.all([deps.api.joinRoom(room.id), deps.api.blocks()]);
    if (!live(c)) {
      for (const t of stream.getTracks()) t.stop();
      // Left while the answer was on its way.
      if (joined.ok && cur?.room !== room.id) void deps.api.leaveRoom(room.id);
      return;
    }
    if (!joined.ok) { end(c, errorText(joined)); return; }
    c.ice = joined.data.iceServers;
    if (blocks.ok) c.blocked = new Set(blocks.data.map((b) => b.id));
    for (const who of joined.data.people) {
      if (who.youBlocked) c.blocked.add(who.id);
      offer(c, peer(c, who.id, who, who.relayOnly, true));
    }
    for (const f of c.waiting.splice(0)) if (f.kind === 'signal') signal(c, f);
    keep(c, joined.data.aliveSeconds);
    renewLater(c, joined.data.seconds);
    every(c, () => look(c), TALK_EVERY_MS);
    draw();
    void load(group);
  }

  function toggleMute(c: In): void {
    c.muted = !c.muted;
    for (const track of c.stream?.getAudioTracks() ?? []) track.enabled = !c.muted;
    if (c.muted) c.talking = false;
    if (c.ice !== null) void deps.api.roomMuted(c.room, c.muted);
    draw();
  }

  function minimise(c: In, on: boolean): void {
    c.minimised = on;
    draw();
    deps.host.querySelector<HTMLElement>(on ? '[data-room="open"]' : '[data-room-first]')?.focus();
  }

  const button = (cls: string, icon: VNode, label: string, onClick: () => void, extra: { first?: boolean; pressed?: boolean } = {}) => (
    <button key={cls} class={`rb ${cls}`} type="button" data-room={cls} data-room-first={extra.first === true ? '' : undefined}
      aria-pressed={extra.pressed === undefined ? undefined : extra.pressed ? 'true' : 'false'} onClick={onClick}>
      <span class="rb-i">{icon}</span><span>{label}</span></button>
  );

  /** `label`: what stands under the picture, where that is not the name. */
  const face = (key: string, name: string, avatar: string | null | undefined, talking: boolean, muted: boolean, waiting: boolean, label = name) => (
    <div key={key} class="room-face" data-face={key} data-talking={talking ? '' : undefined} data-waiting={waiting ? '' : undefined}>
      <Avatar name={name} big picture={avatar} />
      {muted ? <span class="room-muted" role="img" aria-label={say.rooms.muted}>{icons.micOff()}</span> : null}
      <span class="room-who">{label}</span>
      {talking ? <span class="sr-only">{say.rooms.talking}</span> : null}
    </div>
  );

  function screen(c: In): VNode {
    const inside = c.peers.size + 1;
    const blocked = [...c.peers.values()].filter((p) => c.blocked.has(p.id)).map((p) => p.name).join(', ');
    return (
      <div class="call-screen" role="dialog" aria-modal="true" aria-label={c.name}>
        <div class="call-box room-box">
          {c.problem === null ? <button class="call-min" type="button" data-room="minimise" aria-label={say.calls.minimise} onClick={() => minimise(c, true)}>{icons.chevronDown()}</button> : null}
          <div key="who" class="call-who"><h2>{c.name}</h2>
            <p class={c.problem === null ? 'call-state' : 'call-state problem'} role={c.problem === null ? 'status' : 'alert'}>
              {c.problem ?? (c.ice === null ? say.calls.connecting : `${c.under} · ${say.rooms.of(inside, limits().roomPeople)}`)}</p></div>
          {c.problem !== null || c.ice === null ? null : <div key="faces" class="room-faces" data-n={inside}>
            {[...c.peers.values()].map((p) => face(p.id, p.name, p.avatar, p.talking, p.muted, p.pc.connectionState !== 'connected'))}
            {face('me', c.me.name, c.me.avatar, c.talking, c.muted, false, say.common.you)}</div>}
          <div key="grow" class="call-grow" />
          {blocked !== '' && c.problem === null ? <p class="call-note" role="alert">{say.rooms.blockedHere(blocked)}</p>
            : c.problem === null && deps.phone() ? <p class="call-note">{say.rooms.keepOpen}</p> : null}
          {c.problem !== null
            ? <div key="ended" class="call-ctl">{button('close', icons.close(), say.calls.close, () => end(c, null), { first: true })}</div>
            : <div key="controls" class="call-ctl">
                <span key="blank" class="rb blank" aria-hidden="true" />
                {button('hang', icons.call(), say.rooms.leave, () => leave(c), { first: true })}
                {button('mute', c.muted ? icons.micOff() : icons.mic(), say.calls.mute, () => toggleMute(c), { pressed: c.muted })}</div>}
        </div>
      </div>
    );
  }

  /** Minimised: the call bar with the room's name and one mute button; the rest of it opens the room. */
  function bar(c: In): VNode {
    return (
      <div class="call-bar" data-room-bar="">
        <button class="cb-open" type="button" data-room="open" aria-label={say.rooms.backTo(c.name)} onClick={() => minimise(c, false)}>
          {icons.headphones()}<b>{c.name}</b><span>· {say.rooms.people(c.peers.size + 1)}</span><span class="cb-see">{say.rooms.back}</span></button>
        <button class="ib" type="button" data-room="mute" aria-label={say.calls.mute} title={say.calls.mute} aria-pressed={c.muted ? 'true' : 'false'}
          onClick={() => toggleMute(c)}>{c.muted ? icons.micOff() : icons.mic()}</button>
      </div>
    );
  }

  /** The room's screen is a dialog over the whole page: Tab goes round its buttons, never into what is behind. The bar is not one. */
  deps.host.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const buttons = [...deps.host.querySelectorAll<HTMLElement>('.call-screen button')];
    const first = buttons[0], last = buttons.at(-1);
    if (document.activeElement !== (e.shiftKey ? first : last)) return;
    e.preventDefault();
    (e.shiftKey ? last : first)?.focus();
  });

  return {
    of: (group) => lists.get(group),
    load,
    changed(group) { if (lists.has(group) || cur?.group === group) void load(group); },
    join,
    here: () => live(cur) ? cur.room : null,
    frame(f) {
      const c = cur;
      if (!live(c) || f.room !== c.room) return;
      if (f.kind === 'over') {
        // Taken out by a call of one's own (THR-19): the call's screen says enough.
        end(c, f.why === 'elsewhere' ? say.rooms.elsewhere : deps.inCall() ? null : say.errors.notInRoom);
        return;
      }
      if (c.ice === null) c.waiting.push(f);
      else signal(c, f);
    },
    resync() {
      for (const group of new Set([...lists.keys()])) void load(group);
      const c = cur;
      if (!live(c) || c.ice === null) return;
      void deps.api.roomAlive(c.room).then((r) => { if (!r.ok && r.error === 'not_in_room' && live(c)) end(c, errorText(r)); });
    },
    busy: () => live(cur),
    leaving() { if (live(cur) && cur.ice !== null) void deps.api.leaveRoom(cur.room, true); },
    subscribe(fn) { listeners.push(fn); },
  };
}
