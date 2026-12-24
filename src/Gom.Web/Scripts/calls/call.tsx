import { render, type VNode } from 'preact';
import type { Api, ErrorCode, Failure } from '../api.js';
import type { CallFrame } from '../chat/live.js';
import { callLength } from '../chat/model.js';
import * as icons from '../view/icons.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import { Avatar } from '../view/ui.js';
import { createFloat, type FloatingWindows } from './float.js';
import type { Mix } from './mix.js';
import { createCallScreenShare, type AudioSender, type CallScreenShare } from './screen.js';
import { createScreenView, playing } from './screenview.js';
import { sidePanel } from './sidepanel.js';
import { shapePictures } from './shape.js';
import type { Turner } from './turn.js';
import { createCallVideo, type CallVideo, type Facing, type VideoPeer } from './video.js';

/**
 * Calls in the page, voice or video (docs/voice-calls.md, sections 2b, 2c and 2e; the camera is `video.ts`, the shared screen `screen.ts`): one call at a time, one-to-one with a friend, while a Gom page that takes
 * calls is open. The steps go to the server as REST and its news comes back on the socket; the sound goes browser to browser. Each
 * offer and answer carries every address (no trickle ICE), so the page waits for them before sending, up to GATHER_MS.
 */

/** The friend on the other end, as the chat shows them. */
export interface CallPeer { name: string; avatar?: string | null }

/** The part of RTCPeerConnection a call uses, so tests can stand in for it. */
export interface PeerLike extends VideoPeer {
  addTrack(track: MediaStreamTrack, stream: MediaStream): AudioSender;
  createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit>;
  createAnswer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  readonly localDescription: { sdp: string } | null;
  readonly iceGatheringState: string;
  readonly connectionState: string;
  readonly signalingState: string;
  setConfiguration(config: RTCConfiguration): void;
  restartIce?(): void;
  onicegatheringstatechange: (() => void) | null;
  onconnectionstatechange: (() => void) | null;
  ontrack: ((e: { streams: readonly MediaStream[] }) => void) | null;
  close(): void;
}

export type CallApi = Pick<Api, 'callServers' | 'startCall' | 'getCall' | 'acceptCall' | 'declineCall' | 'hangUp' | 'callSdp' | 'callAlive' | 'callCamera' | 'callScreen'>;

export interface CallDeps {
  api: CallApi;
  /** Where the call screen is drawn (an element of its own, over the page). */
  host: HTMLElement;
  peer(config: RTCConfiguration): PeerLike;
  /** The microphone; rejects when the person refuses it or there is none. */
  mic(): Promise<MediaStream>;
  /** The camera facing this way; rejects when the person refuses it or there is none. */
  camera(facing: Facing): Promise<MediaStream>;
  cameraCount(): Promise<number>;
  /** A stream of this one track, for a video element. */
  picture(track: MediaStreamTrack): MediaStream;
  /** The browser's picker for sharing a screen; absent where the browser has none. */
  display?(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  /** Whether the browser can leave this page's own sound out of what it captures. */
  restrictsOwnAudio(): boolean;
  /** The voice and a shared computer's sound as one track (`mix.ts`). */
  mix(mic: MediaStreamTrack, computer: MediaStreamTrack): Mix;
  /** Plays the other side's sound. */
  play(stream: MediaStream | null): void;
  /** The browser's floating windows, where it has them. */
  floating?: FloatingWindows;
  ring: { incoming(): void; outgoing(): void; stop(): void };
  /** The tab's title while a call rings here; null puts the page's own back. */
  title(text: string | null): void;
  /** While true, leaving the page asks first (the browser's own question). */
  guardLeaving(on: boolean): void;
  /** A phone's browser: the call screen asks to keep Gom on screen, since a page in the background loses the microphone. */
  phone(): boolean;
  /** Turns the phone (`turn.ts`); absent where the browser cannot. */
  turn?: Turner;
  /** Keeps the screen on while true (`awake.ts`); absent where the browser cannot. */
  awake?(on: boolean): void;
  /** A phone held sideways. */
  sideways(): boolean;
  /** Whether this browser rings for a call (`calls/here.ts`); when not, a call to you rings elsewhere and is not shown here. */
  takesCalls(): boolean;
  /** Milliseconds, any steady clock. */
  now(): number;
  timer: { set(fn: () => void, ms: number): number; clear(id: number): void };
  newId(): string;
}

/**
 * What a window around the page (the desktop app) is told of the call: ringing for you, on (you are calling, connecting or talking),
 * or none. Only what the app shows: whose call, whether it is video, whether your microphone is off.
 */
export interface CallState { s: 'incoming' | 'active' | 'none'; name: string; video: boolean; muted: boolean }

export interface Calls {
  /** Whether a call can be made from here now (always on a page; in the Android app, once the app has said it takes calls). */
  ready(): boolean;
  /** Calls the friend of this one-to-one chat, with the camera on for a video call. Does nothing while a call is on. */
  start(conversation: string, peer: CallPeer, video?: boolean): Promise<void>;
  /** Whether a video call can be asked for from here. */
  video(): boolean;
  /** The page went out of sight, or came back: the camera is not left filming. */
  hidden(on: boolean): void;
  /** The phone was turned: drawn again for the way it is held now. */
  turned(): void;
  /** A call frame from the socket. */
  frame(frame: CallFrame): void;
  /** The socket came back: what a call missed while it was away is asked for. */
  resync(): void;
  /** True while a call is on (ringing or connected): the page must not reload by itself. */
  busy(): boolean;
  /** The page is closing: a call it is in is hung up on the way out, so the other side is not left waiting. */
  leaving(): void;
  /** Called each time the call's summary changes (`CallState`); the desktop app's alert and tray items follow it. Absent where nothing listens. */
  onState?(callback: (state: CallState) => void): void;
  /**
   * What the desktop app's alert and tray do for the call that is on now: answer or decline the one that rings, mute or hang up the
   * one that is on. Each does nothing when there is no such call, so a late click is harmless.
   */
  answer?(): void;
  decline?(): void;
  mute?(): void;
  hangUp?(): void;
}

/** How long an offer or answer waits for its addresses before it goes with what it has (agreed with H: 3 s). */
export const GATHER_MS = 3000;
/** How long the "ended" screen stays before it closes by itself (mockup 28). */
export const ENDED_MS = 2500;
/**
 * How long a note about what did not work stays (a button that does nothing here, a screen picker that was closed): it goes by itself.
 * "Ended" is 2.5 s and a toast 2 s, but those are one word; these are a sentence or two to read (about 5 s) with a little time over.
 */
export const NOTE_MS = 8000;
/**
 * On a computer's window their shared screen takes the whole call box and the name and the buttons lie over it (`80-calls.css`); they
 * fade after this long without the pointer or a key, and come back at the next one (agreed with H: the picture is the point).
 */
export const CONTROLS_MS = 3000;
/** A connection down this long after a network change is restarted by the caller (agreed with H: about 2 s), then again this often. */
export const RECONNECT_AFTER_MS = 2000;
export const RECONNECT_EVERY_MS = 5000;
/** Down this long, the call is given up. */
export const GIVE_UP_MS = 60_000;
/** A restart's offer with no answer this long is taken as lost on the way, and another is made. */
export const ANSWER_WAIT_MS = 15_000;
/** Answered but never connected this long (a network that lets nothing through): the call is given up, never left "connecting". */
export const CONNECT_MS = 30_000;
/** A relay login is renewed this long before it runs out (3 h logins: at 2 h 50 min; decision 22). */
export const RENEW_BEFORE_S = 600;

type Phase = 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';

interface Current {
  id: string | null;
  conversation: string;
  peer: CallPeer;
  mine: boolean;
  phase: Phase;
  /** The line under the name; while connected, the time is drawn instead. */
  status: string;
  /** An ending that needs reading (a refused microphone, a call that could not be made): stays until closed. */
  problem: boolean;
  muted: boolean;
  connectedAt: number | null;
  pc: PeerLike | null;
  stream: MediaStream | null;
  timers: number[];
  /** Hung up before the server gave the call its id: hung up as soon as it does. */
  cancelled: boolean;
  /** Shrunk to the bar at the top of the chat page (mockups 34, 35). */
  minimised: boolean;
  /** When the connection went down (a network change), while it is down. */
  downSince: number | null;
  /** The newest mid-call offer or answer taken, so an older one arriving late is ignored. */
  rev: number;
  /** A restart's offer: when it went out, or 'lost' when it could not be sent; null before the first. */
  offered: number | 'lost' | null;
  /** Whether a restart's answer is being looked for. */
  chasing: boolean;
  ringSeconds: number;
  video: CallVideo;
  screen: CallScreenShare;
  /** The voice's side of the connection. */
  sound: AudioSender | null;
  /** It rang as a video call. */
  videoCall: boolean;
  /** What was asked for that this call cannot do, while that is being said on the screen. */
  cannot: 'video' | 'screen' | 'taken' | null;
  /** The timer that takes a note about what did not work off the screen (`NOTE_MS`). */
  noteTimer: number | null;
  /** Which troubles were on the screen at the last change (`troubled`), so a new one is told from the old. */
  troubleSeen: boolean[];
}

export function createCalls(deps: CallDeps): Calls {
  let cur: Current | null = null;
  /** Calls the server said had ended before this page knew their id (a decline faster than the start's answer). */
  const endedEarly = new Map<string, string>();

  const live = (c: Current | null): c is Current => c !== null && c === cur && c.phase !== 'ended';

  let pageHidden = false;
  /** The turn button was pressed and the phone has not been let go since. */
  let turnedByUs = false;
  /**
   * On a phone the camera films only while the call is on screen. At a computer it stays on while you look at something else (another
   * tab, the call as a bar), which the bar says.
   */
  const watch = (c: Current) => c.video.pause(deps.phone() && (c.minimised || pageHidden));

  function newVideo(of: () => Current): CallVideo {
    return createCallVideo({
      camera: (facing) => deps.camera(facing),
      picture: (track) => deps.picture(track),
      cameras: () => deps.cameraCount(),
      tell: (on) => { const id = of().id; if (id !== null) void deps.api.callCamera(id, on); },
      changed: () => { if (of() === cur) troubled(of()); },
    });
  }

  /** A redraw after the camera or the screen changed: a note about what did not work starts its time when it comes (CAL-14). */
  function troubled(c: Current): void {
    const now = [c.video.refused, c.video.lost, c.screen.nothingShared, c.screen.problem !== null];
    if (now.some((on, i) => on && !c.troubleSeen[i])) noteFades(c);
    c.troubleSeen = now;
    draw();
  }

  function newScreen(of: () => Current): CallScreenShare {
    return createCallScreenShare({
      display: (options) => deps.display!(options),
      restrictsOwnAudio: () => deps.restrictsOwnAudio(),
      picture: (track) => deps.picture(track),
      tell: async (on) => {
        const id = of().id;
        if (id === null) return 'call_ended';
        const told = await deps.api.callScreen(id, on);
        return told.ok ? null : told.error;
      },
      cameraLimit: (bps) => of().video.limit(bps),
      mix: (mic, computer) => deps.mix(mic, computer),
      changed: () => { if (of() === cur) troubled(of()); },
    });
  }

  /** The call in a window of its own; the page keeps the bar meanwhile. Closed by the person, the whole call comes back. */
  const float = createFloat(deps.floating, () => { if (live(cur)) minimise(cur, false); });
  const canFloat = (): FloatingWindows | undefined => deps.phone() ? undefined : deps.floating;

  async function floatOut(c: Current): Promise<void> {
    await float.show();
    if (!live(c)) float.close();
    else if (float.open) minimise(c, true);
  }

  /** A turn lasts only while their screen is in front of you: gone, minimised or the call over, the phone is let go. */
  function letTurnGo(): void {
    if (!turnedByUs || (cur !== null && !cur.minimised && going(cur) && cur.screen.theirs !== null)) return;
    turnedByUs = false;
    deps.turn!.unlock();
  }

  /** Something to look at: a camera's picture or a shared screen, either way. A voice call lets the screen sleep. */
  const pictured = (c: Current): boolean => c.screen.sharing || c.screen.theirs !== null || c.video.mine !== null || c.video.theirs !== null;

  const NO_CALL: CallState = { s: 'none', name: '', video: false, muted: false };
  const stateListeners: Array<(state: CallState) => void> = [];
  let told = JSON.stringify(NO_CALL);
  /** Tells the listeners of the call's summary, when it is not what they were last told. */
  function announce(): void {
    const state: CallState = cur === null || cur.phase === 'ended' ? NO_CALL
      : { s: cur.phase === 'incoming' ? 'incoming' : 'active', name: cur.peer.name, video: cur.videoCall, muted: cur.muted };
    const key = JSON.stringify(state);
    if (key === told) return;
    told = key;
    for (const f of stateListeners) f(state);
  }

  /** The call box that shows their screen, whose name and buttons fade when nobody moves (`CONTROLS_MS`; only a wide window with a pointer styles it). */
  const sharedBox = (): HTMLElement | null => deps.host.querySelector<HTMLElement>('.call-box[data-screen]');
  let idleTimer: number | null = null;
  let hadNote = false;
  /** The name and buttons are shown, and fade after `CONTROLS_MS` of nothing. */
  function showControls(): void {
    if (idleTimer !== null) { deps.timer.clear(idleTimer); idleTimer = null; }
    const box = sharedBox();
    if (box === null) return;
    box.removeAttribute('data-idle');
    if (deps.phone()) return;
    idleTimer = deps.timer.set(() => { idleTimer = null; sharedBox()?.setAttribute('data-idle', ''); }, CONTROLS_MS);
  }
  /** After each drawing: start the wait for a new picture, show them again with a new note (it lies over the picture, so it must be read), stop when it is gone. */
  function syncControls(): void {
    const box = sharedBox();
    if (box === null) { if (idleTimer !== null) { deps.timer.clear(idleTimer); idleTimer = null; } hadNote = false; return; }
    const note = box.querySelector('.call-note') !== null;
    if (note && !hadNote) showControls();
    else if (idleTimer === null && !box.hasAttribute('data-idle')) showControls();
    hadNote = note;
  }
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin']) deps.host.addEventListener(type, showControls);

  function draw(): void {
    letTurnGo();
    deps.awake?.(cur !== null && going(cur) && pictured(cur));
    render(cur === null ? null : cur.minimised ? bar(cur) : screen(cur), deps.host);
    screenView.settle();
    shapePictures(deps.host);
    syncControls();
    if (cur !== null && float.open) float.draw(floating(cur));
    announce();
  }
  /** A picture arrived or changed size: wherever it is drawn (the page, or the floating window) is shaped again. */
  const reshape = (e: Event) => { const drawn = (e.target as Element).closest('.call-screen, .call-float')?.parentElement; if (drawn) shapePictures(drawn); };

  const screenView = createScreenView(deps.host, reshape);

  /** Shrinks the call to the bar, or brings it back, and puts the focus on what was opened. */
  function minimise(c: Current, on: boolean): void {
    if (!on) float.close();
    c.minimised = on;
    watch(c);
    draw();
    deps.host.querySelector<HTMLElement>(on ? '[data-call="open"]' : '[data-call-first]')?.focus();
  }

  function every(c: Current, fn: () => void, ms: number): void {
    const tick = () => { if (!live(c)) return; fn(); c.timers.push(deps.timer.set(tick, ms)); };
    c.timers.push(deps.timer.set(tick, ms));
  }

  /** Lets go of everything the call holds: the connection, the microphone, the sound, the timers. */
  function release(c: Current): void {
    float.close();
    canFloat()?.auto(null);
    for (const t of c.timers) deps.timer.clear(t);
    c.timers = [];
    if (c.noteTimer !== null) deps.timer.clear(c.noteTimer);
    c.noteTimer = null;
    c.pc?.close();
    c.pc = null;
    for (const track of c.stream?.getTracks() ?? []) track.stop();
    c.stream = null;
    c.video.release();
    c.screen.release();
    deps.play(null);
    deps.ring.stop();
    deps.title(null);
    deps.guardLeaving(false);
  }

  /** A note about what did not work goes by itself after `NOTE_MS`; a new one starts the time again. */
  function noteFades(c: Current): void {
    if (c.noteTimer !== null) deps.timer.clear(c.noteTimer);
    c.noteTimer = deps.timer.set(() => {
      c.noteTimer = null;
      if (c !== cur) return;
      c.cannot = null;
      c.screen.forgetNothing();
      c.video.forgetTrouble();
      draw();
    }, NOTE_MS);
  }

  /** The call is over here: says how, then closes (by itself, or when closed if it needs reading). An empty text closes at once. */
  function finish(c: Current, text: string, problem = false): void {
    if (c !== cur || c.phase === 'ended') return;
    release(c);
    if (text === '') { cur = null; draw(); return; }
    c.minimised = false;
    c.downSince = null;
    c.phase = 'ended';
    c.status = text;
    c.problem = problem;
    if (!problem) c.timers.push(deps.timer.set(() => close(c), ENDED_MS));
    draw();
  }

  function close(c: Current): void {
    if (c !== cur) return;
    release(c);
    cur = null;
    draw();
  }

  function failed(c: Current, failure: Failure): void { finish(c, errorText(failure), true); }

  /** What the server's outcome means to the one reading it. The person called hears nothing of a call that never rang through. */
  function endingText(c: Current, outcome: string): string {
    if (c.connectedAt !== null) return say.calls.endedAfter(callLength(Math.round((deps.now() - c.connectedAt) / 1000)));
    if (outcome === 'failed') return say.calls.failed;
    if (!c.mine) return '';
    return outcome === 'missed' ? say.calls.noAnswer : outcome === 'declined' ? say.calls.declinedByThem : outcome === 'busy' ? say.calls.busy : say.calls.ended;
  }

  async function microphone(c: Current): Promise<MediaStream | null> {
    try {
      const stream = await deps.mic();
      if (!live(c)) { for (const t of stream.getTracks()) t.stop(); return null; }
      return stream;
    } catch {
      finish(c, say.calls.needMic, true);
      return null;
    }
  }

  /** The connection with the microphone on it; its sound is played as it comes. */
  function connect(c: Current, iceServers: RTCIceServer[], stream: MediaStream): PeerLike {
    const pc = deps.peer({ iceServers });
    c.pc = pc;
    c.stream = stream;
    canFloat()?.auto(() => void floatOut(c));
    // Mute may have been pressed before there was a microphone to mute.
    for (const track of stream.getAudioTracks()) { track.enabled = !c.muted; c.sound = pc.addTrack(track, stream); }
    // Their picture can come with no stream of its own: that must not take the sound's place.
    pc.ontrack = (e) => { if (live(c) && e.streams[0] !== undefined) deps.play(e.streams[0]); };
    pc.onconnectionstatechange = () => {
      if (!live(c)) return;
      const state = pc.connectionState;
      if (state === 'connected') {
        c.downSince = null;
        if (c.phase !== 'active') {
          c.phase = 'active';
          c.connectedAt ??= deps.now();
          every(c, draw, 1000);
        }
        draw();
      } else if ((state === 'disconnected' || state === 'failed') && c.phase === 'active') {
        if (c.downSince !== null) return;
        c.downSince = deps.now();
        c.timers.push(deps.timer.set(() => down(c), RECONNECT_AFTER_MS));
        draw();
      } else if (state === 'failed') {
        if (c.id !== null) void deps.api.hangUp(c.id);
        finish(c, say.calls.failed);
      }
    };
    return pc;
  }

  /**
   * The connection is still down: the caller restarts it (only the caller, so the two never offer at once), again every
   * RECONNECT_EVERY_MS, and either side gives up after GIVE_UP_MS.
   */
  function down(c: Current): void {
    if (!live(c) || c.downSince === null) return;
    if (deps.now() - c.downSince >= GIVE_UP_MS) {
      if (c.id !== null) void deps.api.hangUp(c.id);
      finish(c, say.calls.failed);
      return;
    }
    if (c.mine) void restart(c);
    c.timers.push(deps.timer.set(() => down(c), RECONNECT_EVERY_MS));
  }

  /** A new offer that gathers every address again (an ICE restart), sent through the server; the answer comes as a frame. */
  async function restart(c: Current): Promise<void> {
    const pc = c.pc;
    if (!live(c) || pc === null || c.id === null || (pc.signalingState !== 'stable' && !(pc.signalingState === 'have-local-offer' && offerLost(c)))) return;
    c.offered = deps.now();
    chase(c);
    pc.restartIce?.();
    await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
    const sdp = await gathered(pc, true);
    if (!live(c) || c.id === null) return;
    const sent = await deps.api.callSdp(c.id, 'offer', sdp);
    if (!sent.ok) c.offered = 'lost';
  }

  /**
   * A restart is not over until its answer is in, also when this side is connected again: the offer may never have arrived, and the other
   * side is then still down. Looks again every RECONNECT_EVERY_MS until the answer is taken.
   */
  function chase(c: Current): void {
    if (c.chasing) return;
    c.chasing = true;
    const next = () => c.timers.push(deps.timer.set(() => {
      if (!live(c) || (c.pc?.signalingState !== 'have-local-offer')) { c.chasing = false; return; }
      void restart(c);
      next();
    }, RECONNECT_EVERY_MS));
    next();
  }

  /** Whether the restart's offer still waiting will get no answer: it never left, or none has come in ANSWER_WAIT_MS. */
  const offerLost = (c: Current): boolean => c.offered === 'lost' || (c.offered !== null && deps.now() - c.offered >= ANSWER_WAIT_MS);

  /** A mid-call offer (the caller restarted) is answered; an answer (to my restart) is taken. Older ones are ignored. */
  async function renegotiate(c: Current, type: 'offer' | 'answer', sdp: string, rev: number): Promise<void> {
    const pc = c.pc;
    if (!live(c) || pc === null || c.id === null || rev <= c.rev) return;
    c.rev = rev;
    if (type === 'answer') {
      if (c.mine && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type, sdp });
      return;
    }
    if (c.mine) return;
    await pc.setRemoteDescription({ type, sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    const answer = await gathered(pc, true);
    if (live(c) && c.id !== null) await deps.api.callSdp(c.id, 'answer', answer);
  }

  /**
   * Fresh relay logins before the old ones run out (decision 22). Each side renews its own; the caller then restarts the connection
   * once the other side has surely renewed too (it got its login at most the ringing time later), so the restart uses both.
   */
  function renewLater(c: Current, seconds: number): void {
    const wait = Math.max(seconds / 2, seconds - RENEW_BEFORE_S) * 1000;
    c.timers.push(deps.timer.set(() => void renew(c), wait));
  }

  async function renew(c: Current): Promise<void> {
    if (!live(c) || c.id === null || c.pc === null) return;
    const servers = await deps.api.callServers({ callId: c.id });
    if (!live(c) || c.pc === null) return;
    if (!servers.ok) { c.timers.push(deps.timer.set(() => void renew(c), 60_000)); return; }
    c.pc.setConfiguration({ iceServers: servers.data.iceServers });
    renewLater(c, servers.data.seconds);
    if (c.mine) c.timers.push(deps.timer.set(() => void restart(c), (c.ringSeconds + 15) * 1000));
  }

  /** Every address in it, or what there is after GATHER_MS. After a restart a "complete" left from before does not count. */
  function gathered(pc: PeerLike, again = false): Promise<string> {
    return new Promise((resolve) => {
      const done = () => { pc.onicegatheringstatechange = null; deps.timer.clear(t); resolve(pc.localDescription?.sdp ?? ''); };
      const t = deps.timer.set(done, GATHER_MS);
      if (!again && pc.iceGatheringState === 'complete') { done(); return; }
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') done(); };
    });
  }

  function keepAlive(c: Current, seconds: number): void {
    every(c, () => {
      if (c.id === null) return;
      void deps.api.callAlive(c.id).then((r) => { if (!r.ok && r.error === 'call_ended') finish(c, endingText(c, 'completed')); });
    }, Math.max(1, seconds) * 1000);
  }

  function begin(c: Current): void {
    cur = c;
    draw();
    (deps.host.querySelector<HTMLElement>('[data-call-first]'))?.focus();
  }

  /** A call as it begins, before anything has happened to it. */
  function fresh(over: Pick<Current, 'id' | 'conversation' | 'peer' | 'mine' | 'phase' | 'status' | 'videoCall'>): Current {
    const c: Current = { ...over, problem: false, muted: false, connectedAt: null, pc: null, stream: null, timers: [], cancelled: false, minimised: false,
      downSince: null, rev: 0, offered: null, chasing: false, ringSeconds: 45, cannot: null, noteTimer: null, troubleSeen: [], video: newVideo(() => c), screen: newScreen(() => c), sound: null };
    if (over.videoCall) c.video.want(true);
    watch(c);
    return c;
  }

  /** The call screen is a dialog over the whole page: Tab goes round its buttons, never into what is behind. The bar is not one. */
  deps.host.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const buttons = [...deps.host.querySelectorAll<HTMLElement>('.call-screen button')];
    const first = buttons[0], last = buttons.at(-1);
    if (document.activeElement !== (e.shiftKey ? first : last)) return;
    e.preventDefault();
    (e.shiftKey ? last : first)?.focus();
  });

  async function start(conversation: string, peer: CallPeer, video = false): Promise<void> {
    if (cur !== null) return;
    const c = fresh({ id: null, conversation, peer, mine: true, phase: 'outgoing', status: say.calls.calling, videoCall: video });
    begin(c);
    deps.guardLeaving(true);
    const stream = await microphone(c);
    if (stream === null) return;
    const servers = await deps.api.callServers({ conversationId: conversation });
    if (!live(c)) { for (const t of stream.getTracks()) t.stop(); return; }
    if (!servers.ok) { for (const t of stream.getTracks()) t.stop(); failed(c, servers); return; }
    const pc = connect(c, servers.data.iceServers, stream);
    renewLater(c, servers.data.seconds);
    c.video.offered(pc, stream, servers.data.video);
    c.screen.offered(pc, c.sound!, stream.getAudioTracks()[0]!, servers.data.screen);
    await pc.setLocalDescription(await pc.createOffer());
    const offer = await gathered(pc);
    if (!live(c)) return;
    const clientId = deps.newId();
    const send = () => deps.api.startCall(conversation, clientId, offer, video && servers.data.video);
    let started = await send();
    // The reply may be what was lost: the same start again is the same call, so they are not left ringing for nobody.
    if (!started.ok && started.error === 'network') started = await send();
    if (!started.ok) {
      if (!live(c)) return;
      if (started.error === 'call_waiting' && started.id !== undefined) await takeTheirs(c, started.id, started);
      else failed(c, started);
      return;
    }
    const call = started.data;
    if (c.cancelled || !live(c)) { void deps.api.hangUp(call.id); return; }
    c.id = call.id;
    c.ringSeconds = call.ringSeconds;
    const early = endedEarly.get(call.id);
    if (call.state === 'ended' || early !== undefined) { finish(c, endingText(c, call.outcome ?? early ?? 'failed')); return; }
    c.status = say.calls.ringing;
    deps.ring.outgoing();
    keepAlive(c, call.aliveSeconds);
    draw();
  }

  /** They were calling at the same moment: our call gives way, and theirs rings here (its own frame came while ours was on). */
  async function takeTheirs(c: Current, id: string, refused: Failure): Promise<void> {
    const read = await deps.api.getCall(id);
    if (!live(c)) return;
    if (!read.ok || read.data.state !== 'ringing') { failed(c, refused); return; }
    close(c);
    ringIn(id, read.data.conversationId, read.data.caller.displayName, read.data.video);
  }

  /** A call rings here. */
  function ringIn(id: string, conversation: string, name: string, video: boolean): void {
    begin(fresh({ id, conversation, peer: { name }, mine: false, phase: 'incoming', status: video ? say.calls.incomingVideo : say.calls.incoming, videoCall: video }));
    deps.ring.incoming();
    deps.title(say.calls.tabRinging(name));
  }

  /** They answered: their description is taken and the connection comes up. */
  function accepted(c: Current, sdp: string): void {
    deps.ring.stop();
    c.phase = 'connecting';
    c.status = say.calls.connecting;
    deadline(c);
    draw();
    c.video.answered();
    void c.pc?.setRemoteDescription({ type: 'answer', sdp });
  }

  /** The server keeps the newest of each step, for a page that missed its frame while the socket was down. */
  async function resync(c: Current, id: string): Promise<void> {
    const read = await deps.api.getCall(id);
    if (!live(c) || !read.ok) return;
    const call = read.data;
    if (call.state === 'ended') { finish(c, endingText(c, call.outcome ?? 'completed')); return; }
    if (c.phase === 'incoming') { if (call.state === 'active') finish(c, ''); return; }   // answered on another device
    c.video.peerCamera(call.peerCamera);
    c.screen.peerScreen(call.peerScreen);
    c.screen.claimAgain();
    c.video.tellAgain();
    // No offer kept there: after a restart the server numbers them from 1 again, so the old count no longer says which is newer.
    if (call.state === 'active' && call.sdp == null) c.rev = 0;
    if (c.mine && c.phase === 'outgoing' && call.answer !== null) accepted(c, call.answer);
    else if (call.sdp != null) await renegotiate(c, call.sdp.type, call.sdp.sdp, call.sdp.rev);
  }

  async function answer(c: Current): Promise<void> {
    if (!live(c) || c.phase !== 'incoming' || c.id === null) return;
    const id = c.id;
    c.phase = 'connecting';
    c.status = say.calls.connecting;
    deps.ring.stop();
    deps.title(null);
    deps.guardLeaving(true);
    draw();
    const stream = await microphone(c);
    if (stream === null) { void deps.api.declineCall(id); return; }
    const [servers, info] = await Promise.all([deps.api.callServers({ callId: id }), deps.api.getCall(id)]);
    if (!live(c)) { for (const t of stream.getTracks()) t.stop(); return; }
    if (!servers.ok || !info.ok) { for (const t of stream.getTracks()) t.stop(); failed(c, !servers.ok ? servers : info as Failure); return; }
    if (info.data.offer === null) { for (const t of stream.getTracks()) t.stop(); finish(c, info.data.state === 'ended' ? '' : say.calls.failed); return; }
    const pc = connect(c, servers.data.iceServers, stream);
    renewLater(c, servers.data.seconds);
    await pc.setRemoteDescription({ type: 'offer', sdp: info.data.offer });
    c.video.answering(pc, servers.data.video);
    c.screen.answering(pc, c.sound!, stream.getAudioTracks()[0]!, servers.data.screen);
    c.video.peerCamera(info.data.peerCamera);
    c.screen.peerScreen(info.data.peerScreen);
    await pc.setLocalDescription(await pc.createAnswer());
    const sdp = await gathered(pc);
    if (!live(c)) return;
    deadline(c);
    const accepted = await deps.api.acceptCall(id, sdp);
    if (!accepted.ok) {
      // The answer may have arrived with its reply lost: the caller would then be connecting to nobody.
      if (accepted.error === 'network') void deps.api.hangUp(id);
      if (!live(c)) return;
      if (accepted.error === 'call_answered') finish(c, say.calls.answeredElsewhere);
      else if (accepted.error === 'call_ended') finish(c, '');
      else failed(c, accepted);
      return;
    }
    c.video.answered();
    keepAlive(c, accepted.data.aliveSeconds);
  }

  /** Answered: the connection has CONNECT_MS to come up, else the call ends as one that could not connect. */
  function deadline(c: Current): void {
    c.timers.push(deps.timer.set(() => {
      if (!live(c) || c.phase !== 'connecting') return;
      if (c.id !== null) void deps.api.hangUp(c.id);
      finish(c, say.calls.failed);
    }, CONNECT_MS));
  }

  function hangUp(c: Current): void {
    if (!live(c)) return;
    if (c.phase === 'incoming') { if (c.id !== null) void deps.api.declineCall(c.id); finish(c, ''); return; }
    if (c.id === null) c.cancelled = true;
    else void deps.api.hangUp(c.id);
    finish(c, endingText(c, 'completed'));
  }

  function toggleMute(c: Current): void {
    c.muted = !c.muted;
    for (const track of c.stream?.getAudioTracks() ?? []) track.enabled = !c.muted;
    draw();
  }

  const button = (cls: string, icon: VNode, label: string, onClick: () => void, extra: { first?: boolean; pressed?: boolean; off?: boolean } = {}) => (
    <button key={cls} class={`rb ${cls}`} type="button" data-call={cls} data-call-first={extra.first === true ? '' : undefined}
      aria-pressed={extra.pressed === undefined ? undefined : extra.pressed ? 'true' : 'false'} aria-disabled={extra.off === true ? 'true' : undefined} onClick={onClick}>
      <span class="rb-i">{icon}</span><span>{label}</span></button>
  );

  function controls(c: Current): VNode | null {
    if (c.phase === 'incoming') return (
      <div key="ringing" class="call-ctl wide">
        {button('hang', icons.call(), say.calls.decline, () => hangUp(c))}
        {button('answer', c.videoCall ? icons.videoCam() : icons.call(), say.calls.answer, () => void answer(c), { first: true })}</div>
    );
    if (c.phase === 'ended') return c.problem
      ? <div key="ended" class="call-ctl">{button('close', icons.close(), say.calls.close, () => close(c), { first: true })}</div>
      : null;
    // The web cannot choose the speaker: its place holds the screen's button, or stays empty so the end button keeps the middle (mockups 31, 32).
    return (
      <div key="controls" class="call-ctl">
        {shareButton(c)}
        {button('hang', icons.call(), say.calls.end, () => hangUp(c), { first: true })}
        {button('mute', c.muted ? icons.micOff() : icons.mic(), say.calls.mute, () => toggleMute(c), { pressed: c.muted })}</div>
    );
  }

  /** A computer shares its screen; a phone only watches. */
  function shareButton(c: Current): VNode {
    if (deps.display === undefined || deps.phone() || c.phase !== 'active') return <span key="blank" class="rb blank" aria-hidden="true" />;
    const on = c.screen.sharing;
    const taken = !on && c.screen.theirs !== null;
    const off = c.screen.possible !== true || taken;
    return button('share', on ? icons.screenStop() : icons.screenShare(), on ? say.calls.stopShare : say.calls.share, () => {
      c.cannot = null;   // what the last press could not do is not what this one does
      if (off) { c.cannot = taken ? 'taken' : 'screen'; noteFades(c); draw(); return; }
      if (on) c.screen.stop();
      else c.screen.start();
    }, off ? { off } : { pressed: on });
  }

  /** To the other way of how the phone is held now: the button drawn follows the real orientation, however it came about. */
  function turn(): void {
    turnedByUs = true;
    void deps.turn!.lock(deps.sideways() ? 'portrait' : 'landscape');
  }

  function turnButton(): VNode {
    return <div class="call-turn-row"><button class="call-turn" type="button" data-call="turn" onClick={turn}>
      {icons.turn()}<span>{say.calls.turnSide}</span></button></div>;
  }

  /** The line under the name: the time while connected, "reconnecting" while the connection is down, else what is happening. */
  const statusOf = (c: Current): string => c.downSince !== null ? say.calls.reconnecting
    : c.phase === 'active' && c.connectedAt !== null ? callLength(Math.round((deps.now() - c.connectedAt) / 1000)) : c.status;

  const going = (c: Current): boolean => c.phase === 'active' || c.phase === 'connecting' || c.phase === 'outgoing';

  const tool = (name: string, icon: VNode, label: string, onClick: () => void, extra: { pressed?: boolean; off?: boolean } = {}) => (
    <button key={name} class="call-tool" type="button" data-call={name} aria-label={label} title={label}
      aria-pressed={extra.pressed === undefined ? undefined : extra.pressed ? 'true' : 'false'} aria-disabled={extra.off === true ? 'true' : undefined} onClick={onClick}>{icon}</button>
  );

  /** The buttons at the top right: your camera, and front or back on a phone while it is on. */
  function tools(c: Current): VNode | null {
    const ringingVideo = c.phase === 'incoming' && c.videoCall;
    const camera = ringingVideo || (going(c) && c.video.possible !== null);
    const floats = going(c) && canFloat() !== undefined;
    if (!camera && !floats) return null;
    const flip = camera ? flipper(c) : null;
    return (
      <div class="call-tools">
        {floats ? tool('float', icons.floatWindow(), say.calls.float, () => void floatOut(c)) : null}
        {flip !== null ? tool('flip', icons.flipCamera(), say.calls.flipCamera, flip) : null}
        {camera ? cameraTool(c) : null}</div>
    );
  }

  /** The camera's button, wherever it is drawn: how it stands, and what a press does. */
  function cameraButton(c: Current): { on: boolean; off: boolean; press(): void } {
    const off = c.video.possible === false;
    return { on: c.video.wanted && !off, off, press: () => {
      c.cannot = null;
      if (off) { c.cannot = 'video'; noteFades(c); draw(); return; }
      c.video.want(!c.video.wanted);
    } };
  }

  function cameraTool(c: Current): VNode {
    const { on, off, press } = cameraButton(c);
    return tool('camera', on ? icons.videoCam() : icons.videoCamOff(), say.calls.camera, press, off ? { off } : { pressed: on });
  }

  /** Front or back: only on a phone with both, while your camera is on. */
  const flipper = (c: Current): (() => void) | null =>
    c.video.wanted && c.video.possible === true && c.video.mine !== null && c.video.several && deps.phone() ? () => c.video.flip() : null;

  /** Why your camera is not on, when it should be. */
  const cameraTrouble = (c: Current): string | null => c.video.refused ? say.calls.needCamera : c.video.lost ? say.calls.cameraStopped : null;

  const screenTrouble = (c: Current, problem: ErrorCode): string =>
    problem === 'screen_taken' ? say.calls.screenTaken(c.peer.name) : errorText({ ok: false, status: 0, error: problem });

  /** The server only checks the devices of the person called: to them, the old one is one of their own (or the caller's page is). */
  const noScreenNote = (c: Current): string => c.mine ? say.calls.noScreen(c.peer.name) : say.calls.noScreenHere;

  /** Why the button just pressed does nothing; that they are sharing is said only while they still are. */
  const cannotNote = (c: Current): string | null => c.cannot === 'video' ? say.errors.noVideo : c.cannot === 'screen' ? noScreenNote(c)
    : c.cannot === 'taken' && c.screen.theirs !== null ? say.calls.screenTaken(c.peer.name) : null;

  /** The one line that needs saying now, if any. */
  function note(c: Current): VNode | null {
    if (c.downSince !== null) return <p class="call-note">{say.calls.reconnectNote}</p>;
    if (!going(c)) return null;
    const alert = cameraTrouble(c) ?? (c.screen.problem !== null ? screenTrouble(c, c.screen.problem) : cannotNote(c));
    if (alert !== null) return <p class="call-note" role="alert">{alert}</p>;
    const status = c.screen.nothingShared ? say.calls.nothingShared : c.screen.soundLost ? say.calls.soundLost
      : c.screen.sharing ? say.calls.sharing(c.peer.name) : null;
    return status === null ? null : <p class="call-note" role="status">{status}</p>;
  }

  /** Their screen on a phone held sideways: the whole of the height, and the buttons beside it. */
  function sideways(c: Current, shared: MediaStream): VNode {
    const theirs = c.video.theirs;
    const mine = c.video.mine;
    return sidePanel({
      name: c.peer.name,
      status: statusOf(c),
      down: c.downSince !== null,
      screen: screenView.picture(shared),
      face: theirs !== null ? film('', theirs) : <Avatar name={c.peer.name} big picture={c.peer.avatar} />,
      me: mine === null ? null : <div class="call-self side-me">{film(c.video.front ? 'front' : '', mine)}</div>,
      flip: flipper(c),
      camera: c.video.possible === null ? null : cameraButton(c),
      muted: c.muted,
      mute: () => toggleMute(c),
      turn: deps.turn === undefined ? null : turn,
      note: note(c),
      minimise: () => minimise(c, true),
      hang: () => hangUp(c),
    });
  }

  /** What the floating window shows: their screen or picture (or who it is), yours small, and mute, camera and end. */
  function floating(c: Current): VNode {
    const theirs = c.screen.theirs ?? c.video.theirs;
    const mine = c.video.mine;
    return (
      <div class="call-float with-picture" data-phase={c.phase}>
        {theirs !== null ? film(c.screen.theirs !== null ? 'call-picture screen' : 'call-picture', theirs) : null}
        {mine !== null ? <div class="call-self">{film(c.video.front ? 'front' : '', mine)}</div> : null}
        <div class="call-who">{theirs !== null ? null : <Avatar name={c.peer.name} big picture={c.peer.avatar} />}
          <h2>{c.peer.name}</h2><p class="call-state" role="status">{statusOf(c)}</p></div>
        <div class="call-grow" />
        {cameraTrouble(c) !== null ? <p class="call-note" role="alert">{cameraTrouble(c)}</p> : null}
        <div class="call-float-ctl">
          {tool('mute', c.muted ? icons.micOff() : icons.mic(), say.calls.mute, () => toggleMute(c), { pressed: c.muted })}
          {c.video.possible === null ? null : cameraTool(c)}
          <button key="hang" class="call-tool hang" type="button" data-call="hang" aria-label={say.calls.end} title={say.calls.end} onClick={() => hangUp(c)}>{icons.call()}</button>
        </div></div>
    );
  }

  const film = (cls: string, stream: MediaStream) => <video class={cls} autoplay playsinline ref={playing(stream)} onLoadedMetadata={reshape} onResize={reshape} />;

  function screen(c: Current): VNode {
    const down = c.downSince !== null;
    // Their screen takes the card, and their camera goes to a small tile beside yours.
    const shared = going(c) ? c.screen.theirs : null;
    const camera = going(c) ? c.video.theirs : null;
    const theirs = shared ?? camera;
    const mine = going(c) ? c.video.mine : null;
    const ringing = c.videoCall ? say.calls.incomingVideo : say.calls.incoming;
    const dialog = (box: VNode) => <div class="call-screen" role="dialog" aria-modal="true" aria-label={c.phase === 'incoming' ? ringing : c.videoCall ? say.calls.videoCall : say.calls.voiceCall} data-phase={c.phase}>{box}</div>;
    if (shared !== null && deps.sideways()) return dialog(sideways(c, shared));
    return dialog(
      <div key="box" class={`call-box ${theirs !== null ? 'with-picture' : ''}`} data-screen={shared !== null ? '' : undefined}>
        {shared !== null ? screenView.picture(shared) : camera !== null ? film('call-picture', camera) : null}
        {going(c) ? <button class="call-min" type="button" data-call="minimise" aria-label={say.calls.minimise} onClick={() => minimise(c, true)}>{icons.chevronDown()}</button> : null}
        {tools(c)}
        {shared !== null && camera !== null ? <div key="peer" class="call-self peer">{film('', camera)}</div> : null}
        {mine !== null ? <div key="mine" class="call-self">{film(c.video.front ? 'front' : '', mine)}</div> : null}
        <div key="who" class="call-who">{theirs !== null ? null : <Avatar name={c.peer.name} big picture={c.peer.avatar} />}
          <h2>{c.peer.name}</h2>
          <p class={`call-state ${c.problem ? 'problem' : ''} ${down ? 'warn' : ''}`} role={c.problem ? 'alert' : 'status'} data-call-state="">{down ? icons.wifiOff() : null}{statusOf(c)}</p></div>
        <div key="grow" class="call-grow" />
        {note(c) ?? (deps.phone() && going(c) ? <p class="call-note">{say.calls.keepOpen}</p> : null)}
        {shared !== null && deps.phone() && deps.turn !== undefined ? turnButton() : null}
        {controls(c)}
      </div>);
  }

  /** The call minimised: a bar across the top of the chat page; a tap anywhere on it brings the call back. It has no buttons of its own: the call is ended from the full screen. */
  function bar(c: Current): VNode {
    // Their screen is not to be missed: it takes the place of the name and time, with the word that a tap shows it.
    const shared = going(c) && c.downSince === null && c.screen.theirs !== null ? say.calls.theyShare(c.peer.name) : null;
    return (
      <div class="call-bar" data-call-bar="">
        <button class="cb-open" type="button" data-call="open" aria-label={shared !== null ? `${shared}. ${say.calls.watch}` : say.calls.backTo(c.peer.name)} onClick={() => minimise(c, false)}>
          {shared !== null ? <>{icons.screenShare()}<b>{shared}</b></> : <>{icons.call()}<b>{c.peer.name}</b><span>· {statusOf(c)}</span></>}{c.muted ? icons.micOff() : null}
          {c.video.mine !== null ? <span class="cb-cam" role="img" aria-label={say.calls.cameraOn} title={say.calls.cameraOn}>{icons.videoCam()}</span> : null}
          {c.screen.sharing ? <span class="cb-cam" role="img" aria-label={say.calls.screenOn} title={say.calls.screenOn}>{icons.screenShare()}</span> : null}
          <span class="cb-see">{shared !== null ? say.calls.watch : say.calls.returnToCall}</span></button>
      </div>
    );
  }

  return {
    ready: () => true,
    start,
    video: () => true,
    hidden(on) { pageHidden = on; if (cur !== null) watch(cur); },
    turned: () => draw(),
    frame(f) {
      const c = cur;
      if (f.kind === 'incoming') {
        if (c !== null && c.phase !== 'ended') return;   // the server makes a second call "busy" for the person already in one
        if (!deps.takesCalls()) return;   // this browser does not ring: the app, or another device, takes the call
        if (c !== null) close(c);   // an ending still on screen gives way
        ringIn(f.id, f.c, f.from.displayName, f.video);
        return;
      }
      if (c === null || c.id !== f.id) {
        if (f.kind === 'ended' && c?.mine && c.id === null) endedEarly.set(f.id, f.outcome);
        return;
      }
      if (f.kind === 'accepted' && c.mine && live(c) && c.pc !== null) accepted(c, f.sdp);
      else if (f.kind === 'camera') c.video.peerCamera(f.on);
      else if (f.kind === 'screen') c.screen.peerScreen(f.on);
      else if (f.kind === 'sdp') void renegotiate(c, f.type, f.sdp, f.rev);
      else if (f.kind === 'answered_elsewhere' && c.phase === 'incoming') finish(c, '');
      else if (f.kind === 'ended') finish(c, endingText(c, f.outcome));
    },
    resync() { if (live(cur) && cur.id !== null) void resync(cur, cur.id); },
    busy: () => cur !== null && cur.phase !== 'ended',
    leaving() {
      const c = cur;
      if (c === null || c.id === null || c.phase === 'incoming' || c.phase === 'ended') return;
      void deps.api.hangUp(c.id, true);
    },
    onState(callback) { stateListeners.push(callback); },
    answer() { if (cur !== null && cur.phase === 'incoming') void answer(cur); },
    decline() { if (cur !== null && cur.phase === 'incoming') hangUp(cur); },
    mute() { if (cur !== null && going(cur)) toggleMute(cur); },
    hangUp() { if (cur !== null && going(cur)) hangUp(cur); },
  };
}
