import type { ErrorCode } from '../api.js';
import { CAMERA_WHILE_SHARING, type VideoPeer, type VideoSlot } from './video.js';

/**
 * The screen half of one call (docs/voice-calls.md, 2e): your screen going out, and theirs coming in. The screen is the call's second
 * video slot, made with the first offer and empty until sharing starts. The server holds who is sharing: nothing of your screen is
 * sent until it says the turn is yours, and theirs is shown only while it says they are sharing.
 */

/** The voice's side of the connection: what `addTrack` hands back. */
export type AudioSender = Pick<RTCRtpSender, 'replaceTrack' | 'getParameters' | 'setParameters'>;

/** The picker's hints the DOM types do not know yet. */
interface PickerOptions extends DisplayMediaStreamOptions { systemAudio?: 'include' | 'exclude'; windowAudio?: 'include' | 'exclude'; selfBrowserSurface?: 'include' | 'exclude' }

export interface ScreenDeps {
  /** The browser's picker; rejects when the person closes it. */
  display(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  /** Whether the browser can leave this page's own sound out of what it captures. */
  restrictsOwnAudio(): boolean;
  /** A stream of this one track, for a video element. */
  picture(track: MediaStreamTrack): MediaStream;
  /** Tells the server; null when it agreed, else why not. */
  tell(on: boolean): Promise<ErrorCode | null>;
  /** The camera's limit while the screen goes out; null: the usual one. */
  cameraLimit(bps: number | null): void;
  /** Something the screen shows changed. */
  changed(): void;
}

export interface CallScreenShare {
  /** Whether the call can carry a screen; null until its connection is made. */
  readonly possible: boolean | null;
  /** You picked a screen and have not stopped. */
  readonly sharing: boolean;
  /** Why your last try did not go through. */
  readonly problem: ErrorCode | null;
  /** Their screen while they share it. */
  readonly theirs: MediaStream | null;
  /** The caller's side: after the camera's slot, into the first offer. */
  offered(peer: VideoPeer, sound: AudioSender, mic: MediaStreamTrack, possible: boolean): void;
  /** The person called: the second video slot of their offer. */
  answering(peer: VideoPeer, sound: AudioSender, mic: MediaStreamTrack, possible: boolean): void;
  /** Call from the click itself: a browser opens its picker only then. */
  start(): void;
  stop(): void;
  peerScreen(on: boolean): void;
  /** The server may have forgotten who is sharing (it restarted): says so again. */
  claimAgain(): void;
  release(): void;
}

export const SCREEN_MAX_BITRATE = 2_500_000;

export function createCallScreenShare(deps: ScreenDeps): CallScreenShare {
  let slot: VideoSlot | null = null;
  let possible: boolean | null = null;
  let picking = false;
  let capture: MediaStream | null = null;
  let problem: ErrorCode | null = null;
  let peerOn = false;
  let theirs: MediaStream | null = null;
  let released = false;
  /** Changes run one at a time, so a stop never overtakes the start before it. */
  let queue: Promise<void> = Promise.resolve();
  const run = (step: () => Promise<void>) => { queue = queue.then(step).catch(() => undefined); };

  const stopTracks = (stream: MediaStream) => { for (const t of stream.getTracks()) t.stop(); };

  /** Lets the capture go at once, so the browser stops showing that the screen is being read. */
  function drop(): void {
    if (capture !== null) stopTracks(capture);
    capture = null;
  }

  async function send(stream: MediaStream): Promise<void> {
    if (capture !== stream) return;
    const refused = await deps.tell(true);
    if (capture !== stream) return;   // stopped meanwhile: what stopped it says so next
    if (refused !== null) {
      problem = refused;
      drop();
      deps.changed();
      // Unless the turn is someone else's, the server may have heard: give it back.
      if (refused !== 'screen_taken') await deps.tell(false);
      return;
    }
    const [track] = stream.getVideoTracks();
    track!.contentHint = 'detail';
    try {
      await slot!.sender.replaceTrack(track!);
    } catch {
      stop();
      return;
    }
    const parameters = slot!.sender.getParameters();
    parameters.degradationPreference = 'maintain-resolution';
    for (const encoding of parameters.encodings ?? []) encoding.maxBitrate = SCREEN_MAX_BITRATE;
    await slot!.sender.setParameters(parameters).catch(() => undefined);
    deps.cameraLimit(CAMERA_WHILE_SHARING);
  }

  async function unsend(): Promise<void> {
    await slot?.sender.replaceTrack(null).catch(() => undefined);
    deps.cameraLimit(null);
    await deps.tell(false);
  }

  function stop(): void {
    if (capture === null) return;
    drop();
    deps.changed();
    run(unsend);
  }

  function options(): PickerOptions {
    // Their own voice must not come back to them: Gom's sound is left out of the capture, or else only a tab's sound is offered.
    const sound: PickerOptions = deps.restrictsOwnAudio()
      ? { audio: { restrictOwnAudio: true } as MediaTrackConstraints, systemAudio: 'include' }
      : { audio: true, systemAudio: 'exclude', windowAudio: 'exclude' };
    return { video: true, ...sound, selfBrowserSurface: 'exclude' };
  }

  function use(to: VideoSlot): void {
    slot = to;
    theirs = deps.picture(to.receiver.track);
  }

  return {
    get possible() { return possible; },
    get sharing() { return capture !== null; },
    get problem() { return problem; },
    get theirs() { return peerOn ? theirs : null; },
    offered(peer, _sound, _mic, can) {
      possible = can;
      if (can) use(peer.addTransceiver('video', { direction: 'sendrecv' }));
    },
    answering(peer, _sound, _mic, can) {
      const second = can ? peer.getTransceivers().filter((t) => t.receiver.track.kind === 'video')[1] : undefined;
      possible = second !== undefined;
      if (second === undefined) return;
      second.direction = 'sendrecv';
      use(second);
    },
    start() {
      if (released || slot === null || picking || capture !== null) return;
      problem = null;
      picking = true;
      deps.changed();
      void deps.display(options()).then((stream) => {
        picking = false;
        const [track] = stream.getVideoTracks();
        if (released || track === undefined) { stopTracks(stream); return; }
        capture = stream;
        track.onended = () => { if (capture === stream) stop(); };
        deps.changed();
        run(() => send(stream));
      }, () => { picking = false; });
    },
    stop,
    peerScreen(on) {
      peerOn = on;
      if (!on && problem === 'screen_taken') problem = null;
      deps.changed();
    },
    claimAgain() {
      const stream = capture;
      if (stream === null) return;
      run(async () => {
        if (capture !== stream || await deps.tell(true) !== 'screen_taken' || capture !== stream) return;
        problem = 'screen_taken';
        stop();
      });
    },
    release() {
      released = true;
      drop();
      slot = null;
      theirs = null;
    },
  };
}
