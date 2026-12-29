import { render, type VNode } from 'preact';
import type { Api, AudioRoom, RoomPerson } from '../api.js';
import { GATHER_MS, NOTE_MS, RENEW_BEFORE_S, type PeerLike } from '../calls/call.js';
import type { Mix } from '../calls/mix.js';
import type { AudioSender } from '../calls/screen.js';
import { createScreenView } from '../calls/screenview.js';
import { shapePictures } from '../calls/shape.js';
import type { VideoSlot } from '../calls/video.js';
import type { RoomFrame } from '../chat/live.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import * as icons from '../view/icons.js';
import { Avatar } from '../view/ui.js';
import { createRoomShare } from './share.js';
import type { Turner } from '../calls/turn.js';
import type { Meter } from './talking.js';

/**
 * Audio rooms in the page (docs/threads-and-rooms.md): which rooms a group has and who is in them, and being in one. Everyone inside
 * connects to everyone else; the one joining offers to each already there, and the server only passes offers and answers on. Each
 * carries every address (no trickle ICE), as a call's do.
 */

export type RoomApi = Pick<Api, 'rooms' | 'blocks' | 'joinRoom' | 'leaveRoom' | 'roomAlive' | 'roomRelay' | 'roomSignal' | 'roomMuted' | 'roomScreen'>;

export interface RoomDeps {
  api: RoomApi;
  /** Where the room's screen and bar are drawn (an element of its own, over the page). */
  host: HTMLElement;
  peer(config: RTCConfiguration): PeerLike;
  mic(): Promise<MediaStream>;
  /** One person's sound: played while there is a stream. */
  player(): { play(stream: MediaStream | null): void };
  meter(stream: MediaStream): Meter;
  /** The browser's picker for sharing a screen; absent where the browser has none. */
  display?(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  restrictsOwnAudio(): boolean;
  mix(mic: MediaStreamTrack, computer: MediaStreamTrack): Mix;
  /** A stream of this one track, for a video element. */
  picture(track: MediaStreamTrack): MediaStream;
  /** A one-to-one call is on: a room is not joined meanwhile (THR-19). */
  inCall(): boolean;
  guardLeaving(on: boolean): void;
  phone(): boolean;
  /** Turns the phone (`calls/turn.ts`); absent where the browser cannot. */
  turn?: Turner;
  /** Keeps the screen on while true (`calls/awake.ts`); absent where the browser cannot. */
  awake?(on: boolean): void;
  /** A phone held sideways. */
  sideways(): boolean;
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
  /** The phone was turned: drawn again for the way it is held now. */
  turned(): void;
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
  /** What sends the voice, and the slot a shared screen goes out on and theirs comes in on. */
  sound: AudioSender;
  video: VideoSlot | null;
  /** Their screen's stream, shown only while the server says they are sharing. */
  screen: MediaStream | null;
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
  /** Who is sharing their screen, as the server says. */
  sharing: string | null;
  share: ReturnType<typeof createRoomShare>;
  note: number | null;
  /** What the share button just pressed could not do. */
  told: string | null;
}

const fingerprint = (sdp: string): string | null => /^a=fingerprint:(.+)$/m.exec(sdp)?.[1]?.trim() ?? null;

export function createRooms(deps: RoomDeps): Rooms {
  let cur: In | null = null;
  const lists = new Map<string, AudioRoom[]>();
  const listeners: Array<() => void> = [];
  let asked = 0;

  const live = (c: In | null): c is In => c !== null && c === cur && c.problem === null;

  /** A picture arrived or changed size: shaped again where it is drawn. */
  const reshape = () => shapePictures(deps.host);
  const screenView = createScreenView(deps.host, reshape);

  /** The turn button was pressed and the phone has not been let go since. */
  let turnedByUs = false;

  function draw(): void {
    render(cur === null ? null : cur.minimised ? bar(cur) : screen(cur), deps.host);
    // A turn lasts only while their screen is in front of you: gone, minimised or out of the room, the phone is let go.
    if (turnedByUs && (cur === null || cur.minimised || !live(cur) || sharer(cur)?.screen == null)) {
      turnedByUs = false;
      deps.turn!.unlock();
    }
    // A phone stays awake while there is a shared screen to look at (THR-28).
    deps.awake?.(deps.phone() && live(cur) && sharer(cur) !== null);
    screenView.settle();
    shapePictures(deps.host);
  }

  /** A note about what did not work goes by itself, as a call's does. */
  function noteFades(c: In): void {
    if (c.note !== null) deps.timer.clear(c.note);
    c.note = deps.timer.set(() => { c.note = null; if (c !== cur) return; c.share.forget(); c.told = null; draw(); }, NOTE_MS);
  }

  function newShare(of: () => In): ReturnType<typeof createRoomShare> {
    let had = false;
    return createRoomShare({
      display: (options) => deps.display!(options),
      restrictsOwnAudio: () => deps.restrictsOwnAudio(),
      mix: (mic, computer) => deps.mix(mic, computer),
      tell: async (on) => {
        const told = await deps.api.roomScreen(of().room, on);
        return told.ok ? null : told.error;
      },
      mic: () => of().stream!.getAudioTracks()[0]!,
      targets: () => [...of().peers.values()],
      changed: () => {
        const c = of();
        if (c !== cur) return;
        const trouble = c.share.nothingShared || c.share.problem !== null;
        if (trouble && !had) noteFades(c);
        had = trouble;
        draw();
      },
    });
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
    if (c.note !== null) deps.timer.clear(c.note);
    c.note = null;
    c.share.release();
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
    let sound: AudioSender | null = null;
    for (const track of c.stream!.getAudioTracks()) sound = pc.addTrack(track, c.stream!);
    // The offer carries the screen's slot, so that sharing later needs no new offer.
    const video = offers ? pc.addTransceiver('video', { direction: 'sendrecv' }) : null;
    const p: Peer = {
      sound: sound!, video, screen: video === null ? null : deps.picture(video.receiver.track), id, name: who?.displayName ?? '', avatar: who?.avatar, muted: who?.muted ?? false, pc, player: deps.player(), meter: null, talking: false,
      mine: offers, relayOnly, mark: null, retry: null, queue: Promise.resolve(), born: asked,
    };
    c.peers.set(id, p);
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      // The screen's slot has no stream of its own: it must not take the sound's place.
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
      if (them.video === null) {
        const slot = them.pc.getTransceivers().find((t) => t.receiver.track.kind === 'video');
        if (slot !== undefined) {
          slot.direction = 'sendrecv';
          them.video = slot;
          them.screen = deps.picture(slot.receiver.track);
          c.share.refresh();
        }
      }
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
    c.sharing = room.sharing;
    let went = false;
    for (const p of c.peers.values()) {
      const who = room.people.find((x) => x.id === p.id);
      if (who !== undefined) { p.name = who.displayName; p.avatar = who.avatar; p.muted = who.muted; }
      else if (p.born < at) { drop(p); c.peers.delete(p.id); went = true; }
    }
    if (went) c.share.refresh();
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
      talking: false, ice: null, waiting: [], peers: new Map(), blocked: new Set(), timers: [], sharing: null, note: null, told: null,
      share: newShare(() => c),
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
    c.sharing = joined.data.sharing;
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

  /** Whoever else is sharing, while the server says so. */
  const sharer = (c: In): Peer | null => (c.sharing === null ? null : c.peers.get(c.sharing) ?? null);

  /** A computer shares; a phone only watches (THR-24). */
  function shareButton(c: In): VNode {
    if (deps.display === undefined || deps.phone() || c.ice === null) return <span key="blank" class="rb blank" aria-hidden="true" />;
    const on = c.share.sharing;
    const taken = !on && sharer(c) !== null;
    return (
      <button key="share" class="rb share" type="button" data-room="share" aria-pressed={on ? 'true' : 'false'} aria-disabled={taken ? 'true' : undefined}
        onClick={() => {
          if (taken) { tellNote(c, say.calls.screenTaken(sharer(c)!.name)); return; }
          c.told = null;
          if (on) c.share.stop();
          else c.share.start();
        }}>
        <span class="rb-i">{on ? icons.screenStop() : icons.screenShare()}</span><span>{on ? say.calls.stopShare : say.calls.share}</span></button>
    );
  }

  /** A line that goes by itself: what the button just pressed could not do. */
  function tellNote(c: In, words: string): void {
    c.told = words;
    noteFades(c);
    draw();
  }

  /** The one line about sharing that needs saying, if any. */
  function shareNote(c: In): string | null {
    if (c.told !== null) return c.told;
    if (c.share.problem !== null) return c.share.problem === 'screen_taken' && sharer(c) !== null ? say.calls.screenTaken(sharer(c)!.name)
      : errorText({ ok: false, status: 0, error: c.share.problem });
    return c.share.nothingShared ? say.calls.nothingShared : c.share.soundLost ? say.calls.soundLost : null;
  }

  /** Every face in the room, yours last. */
  const faces = (c: In): VNode[] => [
    ...[...c.peers.values()].map((p) => face(p.id, p.name, p.avatar, p.talking, p.muted, p.pc.connectionState !== 'connected')),
    face('me', c.me.name, c.me.avatar, c.talking, c.muted, false, say.common.you),
  ];

  /** To the other way of how the phone is held now. */
  function turn(): void {
    turnedByUs = true;
    void deps.turn!.lock(deps.sideways() ? 'portrait' : 'landscape');
  }

  /** Their screen on a phone held sideways: the whole of the height, the faces in a column and the buttons beside it (THR-27). */
  function sideways(c: In, shared: MediaStream, name: string, trouble: string | null): VNode {
    return (
      <div class="call-screen" role="dialog" aria-modal="true" aria-label={c.name}>
        <div key="side" class="call-box side room-side">
          {screenView.picture(shared)}
          {trouble === null ? null : <div class="side-note"><p class="call-note" role="alert">{trouble}</p></div>}
          <div class="side-faces">{faces(c)}</div>
          <aside class="side-panel">
            <div class="side-head">
              <button class="side-min" type="button" data-room="minimise" aria-label={say.calls.minimise} onClick={() => minimise(c, true)}>{icons.chevronDown()}</button>
              <div><h2>{c.name}</h2><p class="side-state" role="status">{say.rooms.isSharing(name)}</p></div>
            </div>
            <div class="call-grow" />
            <div class="side-keys">
              <button class="side-key" type="button" data-room="mute" aria-pressed={c.muted ? 'true' : 'false'} onClick={() => toggleMute(c)}>
                <span class="side-key-i">{c.muted ? icons.micOff() : icons.mic()}</span><span>{say.calls.mute}</span></button>
              {deps.turn === undefined ? null : <button class="side-key" type="button" data-room="turn" onClick={turn}>
                <span class="side-key-i">{icons.turn()}</span><span>{say.calls.turnUp}</span></button>}
            </div>
            <button class="side-end" type="button" data-room="hang" data-room-first="" onClick={() => leave(c)}>{icons.call()}<span>{say.rooms.leave}</span></button>
          </aside>
        </div>
      </div>
    );
  }

  function screen(c: In): VNode {
    const theirs = c.problem === null ? sharer(c) : null;
    const trouble = c.problem === null ? shareNote(c) : null;
    if (theirs?.screen != null && deps.sideways()) return sideways(c, theirs.screen, theirs.name, trouble);
    const sharingLine = theirs !== null ? say.rooms.isSharing(theirs.name) : c.share.sharing ? say.rooms.youShare : null;
    const inside = c.peers.size + 1;
    const blocked = [...c.peers.values()].filter((p) => c.blocked.has(p.id)).map((p) => p.name).join(', ');
    return (
      <div class="call-screen" role="dialog" aria-modal="true" aria-label={c.name}>
        <div class={theirs !== null ? 'call-box room-box with-screen' : 'call-box room-box'}>
          {c.problem === null ? <button class="call-min" type="button" data-room="minimise" aria-label={say.calls.minimise} onClick={() => minimise(c, true)}>{icons.chevronDown()}</button> : null}
          <div key="who" class="call-who"><h2>{c.name}</h2>
            <p class={c.problem === null ? 'call-state' : 'call-state problem'} role={c.problem === null ? 'status' : 'alert'}>
              {c.problem ?? (c.ice === null ? say.calls.connecting : sharingLine ?? `${c.under} · ${say.rooms.of(inside, limits().roomPeople)}`)}</p></div>
          {theirs?.screen == null ? null : screenView.picture(theirs.screen)}
          {theirs?.screen == null || !deps.phone() || deps.turn === undefined ? null : <div key="turn" class="call-turn-row">
            <button class="call-turn" type="button" data-room="turn" onClick={turn}>{icons.turn()}<span>{say.calls.turnSide}</span></button></div>}
          {c.problem !== null || c.ice === null ? null : <div key="faces" class="room-faces" data-n={inside}>
            {faces(c)}</div>}
          <div key="grow" class="call-grow" />
          {trouble !== null ? <p class="call-note" role="alert">{trouble}</p>
            : blocked !== '' && c.problem === null ? <p class="call-note" role="alert">{say.rooms.blockedHere(blocked)}</p>
            : c.problem === null && deps.phone() ? <p class="call-note">{say.rooms.keepOpen}</p> : null}
          {c.problem !== null
            ? <div key="ended" class="call-ctl">{button('close', icons.close(), say.calls.close, () => end(c, null), { first: true })}</div>
            : <div key="controls" class="call-ctl">
                {shareButton(c)}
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
        <button class="cb-open" type="button" data-room="open" aria-label={sharer(c) !== null ? `${say.calls.theyShare(sharer(c)!.name)}. ${say.calls.watch}` : say.rooms.backTo(c.name)} onClick={() => minimise(c, false)}>
          {sharer(c) !== null ? <>{icons.screenShare()}<b>{say.calls.theyShare(sharer(c)!.name)}</b><span class="cb-see">{say.calls.watch}</span></>
            : <>{icons.headphones()}<b>{c.name}</b><span>· {say.rooms.people(c.peers.size + 1)}</span>
              {c.share.sharing ? <span class="cb-cam" role="img" aria-label={say.calls.screenOn} title={say.calls.screenOn}>{icons.screenShare()}</span> : null}
              <span class="cb-see">{say.rooms.back}</span></>}</button>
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
      c.share.claimAgain();
    },
    busy: () => live(cur),
    leaving() { if (live(cur) && cur.ice !== null) void deps.api.leaveRoom(cur.room, true); },
    subscribe(fn) { listeners.push(fn); },
    turned: () => draw(),
  };
}
