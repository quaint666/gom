import { vi } from 'vitest';
import type { CallInfo, CallServers } from '../Scripts/api.js';
import { createCalls, type CallApi, type CallDeps, type PeerLike } from '../Scripts/calls/call.js';
import { flush, ok } from './helpers.js';

/** A page's calls with everything outside them faked: the server, the connection, the microphone, the camera and the clock. */

export const CHAT = 'c-1';
export const ID = 'call-1';
export const servers: CallServers = { iceServers: [{ urls: 'stun:stun.example:3478' }], relay: false, seconds: 10_800, video: false, screen: false };
export const info = (over: Partial<CallInfo> = {}): CallInfo => ({
  id: ID, conversationId: CHAT, state: 'ringing', outcome: null, callerId: 'u-me', calleeId: 'u-mom', caller: { id: 'u-me', displayName: 'Con' },
  offer: null, answer: null, video: false, peerCamera: false, peerScreen: false, ringSeconds: 45, aliveSeconds: 30, ...over,
});

/** A WebRTC connection that does what a test tells it: gathering finishes when `gatherNow()` is called, the state moves on `state()`. */
/** A connection's video slot: what is on it now, and its bitrate limit. */
export class FakeVideo {
  sent: (MediaStreamTrack | null)[] = [];
  parameters = { encodings: [{}] as { maxBitrate?: number }[] };
  receiver = { track: { kind: 'video' } as MediaStreamTrack };
  sender = {
    replaceTrack: async (track: MediaStreamTrack | null) => { this.sent.push(track); },
    getParameters: () => this.parameters as unknown as RTCRtpSendParameters,
    setParameters: async (p: RTCRtpSendParameters) => { this.parameters = p as unknown as typeof this.parameters; },
  };
  constructor(public direction: RTCRtpTransceiverDirection) {}
}

export class FakePeer implements PeerLike {
  local: RTCSessionDescriptionInit | null = null;
  remote: RTCSessionDescriptionInit[] = [];
  tracks: MediaStreamTrack[] = [];
  closed = false;
  iceGatheringState = 'new';
  connectionState = 'new';
  signalingState = 'stable';
  configs: RTCConfiguration[] = [];
  offers: (RTCOfferOptions | undefined)[] = [];
  restarts = 0;
  onicegatheringstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((e: { streams: readonly MediaStream[] }) => void) | null = null;
  constructor(readonly config: RTCConfiguration) {}
  get localDescription() { return this.local === null ? null : { sdp: `${this.local.sdp}+addresses` }; }
  addTrack(track: MediaStreamTrack) { this.tracks.push(track); return this.sound.sender; }
  video: FakeVideo[] = [];
  /** The voice's side of the connection: what addTrack returned. */
  sound = new FakeVideo('sendrecv');
  addTransceiver(_kind: 'video', init: RTCRtpTransceiverInit) { const t = new FakeVideo(init.direction ?? 'sendrecv'); this.video.push(t); return t; }
  /** As a browser lists them: the voice's first, then the pictures in the order of the offer. */
  getTransceivers() { return [{ direction: 'sendrecv' as RTCRtpTransceiverDirection, sender: this.sound.sender, receiver: { track: { kind: 'audio' } as MediaStreamTrack } }, ...this.video]; }
  async createOffer(options?: RTCOfferOptions) { this.offers.push(options); return { type: 'offer' as const, sdp: options?.iceRestart ? 'v=0 offer again' : 'v=0 offer' }; }
  async createAnswer() { return { type: 'answer' as const, sdp: 'v=0 answer' }; }
  async setLocalDescription(d: RTCSessionDescriptionInit) { this.local = d; this.iceGatheringState = 'gathering'; this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable'; }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remote.push(d);
    this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable';
    if (d.type === 'offer' && d.sdp?.includes('video') && this.video.length === 0) {
      this.video.push(new FakeVideo('recvonly'));
      if (d.sdp.includes('screen')) this.video.push(new FakeVideo('recvonly'));
    }
  }
  setConfiguration(c: RTCConfiguration) { this.configs.push(c); }
  restartIce() { this.restarts++; }
  close() { this.closed = true; }
  gatherNow() { this.iceGatheringState = 'complete'; this.onicegatheringstatechange?.(); }
  state(s: string) { this.connectionState = s; this.onconnectionstatechange?.(); }
}

export function fakeTrack() { return { enabled: true, stopped: false, contentHint: '', onended: null as (() => void) | null, stop() { this.stopped = true; } }; }

export function setup(over: { api?: Partial<{ [K in keyof CallApi]: ReturnType<typeof vi.fn> }>; mic?: () => Promise<MediaStream>; phone?: boolean; takesCalls?: boolean; camera?: (facing: string) => Promise<MediaStream>; cameraCount?: number; floating?: boolean; display?: false | (() => Promise<MediaStream>); restrictsOwnAudio?: boolean; screenSound?: boolean; mix?: CallDeps['mix']; sideways?: boolean; turn?: false } = {}) {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const peers: FakePeer[] = [];
  const track = fakeTrack();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  /** Every camera opened, in order. */
  const cameras: { facing: string; track: ReturnType<typeof fakeTrack> }[] = [];
  const openCamera = async (facing: string) => {
    const lens = fakeTrack();
    cameras.push({ facing, track: lens });
    return { getTracks: () => [lens], getVideoTracks: () => [lens] } as unknown as MediaStream;
  };
  /** Every screen asked for: the options, and what was handed back. */
  const screens: { options: DisplayMediaStreamOptions; track: ReturnType<typeof fakeTrack>; sound: ReturnType<typeof fakeTrack> | null }[] = [];
  const openScreen = async (options: DisplayMediaStreamOptions) => {
    const view = fakeTrack();
    const heard = over.screenSound === true ? fakeTrack() : null;
    screens.push({ options, track: view, sound: heard });
    return { getTracks: () => (heard === null ? [view] : [view, heard]), getVideoTracks: () => [view], getAudioTracks: () => (heard === null ? [] : [heard]) } as unknown as MediaStream;
  };
  /** Every mix made of the voice and a computer's sound. */
  const mixes: { mic: unknown; computer: unknown; track: ReturnType<typeof fakeTrack>; closed: boolean }[] = [];
  const mix = (mic: MediaStreamTrack, computer: MediaStreamTrack) => {
    const made = { mic, computer, track: fakeTrack(), closed: false };
    mixes.push(made);
    return { track: made.track as unknown as MediaStreamTrack, close: () => { made.closed = true; } };
  };
  let clock = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextTimer = 1;
  const api = {
    callServers: vi.fn(async () => ok(servers)),
    startCall: vi.fn(async () => ok(info())),
    getCall: vi.fn(async () => ok(info({ offer: 'v=0 their offer' }))),
    acceptCall: vi.fn(async () => ok(info({ state: 'active' }))),
    declineCall: vi.fn(async () => ok(undefined)),
    hangUp: vi.fn(async () => ok(undefined)),
    callSdp: vi.fn(async () => ok({ rev: 1 })),
    callAlive: vi.fn(async () => ok(undefined)),
    callCamera: vi.fn(async () => ok(undefined)),
    callScreen: vi.fn(async () => ok(undefined)),
    ...over.api,
  };
  const turn = { lock: vi.fn(async () => undefined), unlock: vi.fn() };
  const awake = vi.fn<(on: boolean) => void>();
  let sideways = over.sideways ?? false;
  const ring = { incoming: vi.fn<() => void>(), outgoing: vi.fn<() => void>(), stop: vi.fn<() => void>() };
  const deps: CallDeps & { ring: typeof ring } = {
    api: api as unknown as CallApi, host,
    peer: (config) => { const p = new FakePeer(config); peers.push(p); return p; },
    mic: over.mic ?? (async () => stream),
    play: vi.fn(),
    camera: over.camera ?? openCamera,
    cameraCount: async () => over.cameraCount ?? 2,
    picture: (t) => ({ of: t }) as unknown as MediaStream,
    ...(over.display === false ? {} : { display: over.display ?? openScreen }),
    restrictsOwnAudio: () => over.restrictsOwnAudio ?? false,
    mix: over.mix ?? mix,
    ring,
    title: vi.fn(),
    guardLeaving: vi.fn(),
    awake,
    phone: () => over.phone ?? false,
    takesCalls: () => over.takesCalls ?? true,
    ...(over.turn === false ? {} : { turn }),
    sideways: () => sideways,
    now: () => clock,
    timer: { set: (fn, ms) => { const id = nextTimer++; timers.set(id, { at: clock + ms, fn }); return id; }, clear: (id) => { timers.delete(id); } },
    newId: () => 'client-1',
  };
  /** Moves the clock on, running each timer that comes due, in order. */
  const pass = async (ms: number) => {
    const until = clock + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      clock = due[1].at;
      due[1].fn();
      for (let i = 0; i < 6; i++) await Promise.resolve();   // what the timer started settles (faster than a full flush, over hours)
    }
    clock = until;
    await flush();
  };
  /** Windows the page has opened to float a call in, newest last. */
  const windows: (Window & { closed: boolean; leave(): void })[] = [];
  /** What the browser calls to float by itself (a switch to another tab). */
  const auto: { open: (() => void) | null } = { open: null };
  if (over.floating) deps.floating = {
    open: async () => {
      const document_ = document.implementation.createHTMLDocument();
      let left: (() => void) | null = null;
      const win = { document: document_, closed: false, addEventListener: (name: string, fn: () => void) => { if (name === 'pagehide') left = fn; },
        close() { if (this.closed) return; this.closed = true; left?.(); }, leave() { this.close(); } };
      windows.push(win as never);
      return win as never;
    },
    auto: (open) => { auto.open = open; },
  };
  const calls = createCalls(deps);
  const text = () => host.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  /** The phone is turned (or turned back): what `sideways()` answers, and the page told so. */
  const side = (on: boolean) => { sideways = on; calls.turned(); };
  const press = async (which: string) => { host.querySelector<HTMLButtonElement>(`[data-call="${which}"]`)!.click(); await flush(); };
  return { calls, api, deps, host, peers, track, cameras, screens, mixes, pass, text, press, windows, auto, turn, awake, side };
}

/** Calls and waits until the offer has gone and it rings on the other side. */
export async function ringingOut(t: ReturnType<typeof setup>) {
  const started = t.calls.start(CHAT, { name: 'Mẹ' });
  await flush(); await flush();
  t.peers[0]!.gatherNow();
  await started;
}

