import type { ErrorCode } from '../api.js';
import type { Mix } from './mix.js';
import { CAMERA_WHILE_SHARING, type VideoPeer, type VideoSlot } from './video.js';

/**
 * The screen half of one call (docs/voice-calls.md, 2e): your screen going out, and theirs coming in. The screen is the call's second
 * video slot, made with the first offer and empty until sharing starts. The server holds who is sharing: nothing of your screen is
 * sent until it says the turn is yours, and theirs is shown only while it says they are sharing. A computer's sound goes out mixed into
 * the voice (`mix.ts`).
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
  /** The voice and the computer's sound as one track. */
  mix(mic: MediaStreamTrack, computer: MediaStreamTrack): Mix;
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
  /** The computer's sound stopped by itself while the screen went on. */
  readonly soundLost: boolean;
  /** The last try ended with no screen picked. A browser refusing and a person closing its picker look the same. */
  readonly nothingShared: boolean;
  /** Their screen while they share it. */
  readonly theirs: MediaStream | null;
  /** The caller's side: after the camera's slot, into the first offer. */
  offered(peer: VideoPeer, sound: AudioSender, mic: MediaStreamTrack, possible: boolean): void;
  /** The person called: the second video slot of their offer. */
  answering(peer: VideoPeer, sound: AudioSender, mic: MediaStreamTrack, possible: boolean): void;
  /** Call from the click itself: a browser opens its picker only then. */
  start(): void;
  stop(): void;
  /** Lets go of "nothing was shared": that line is for a moment after the picker closed, not for the rest of the call. */
  forgetNothing(): void;
  peerScreen(on: boolean): void;
  /** The server may have forgotten who is sharing (it restarted): says so again. */
  claimAgain(): void;
  release(): void;
}

export const SCREEN_MAX_BITRATE = 2_500_000;
/** The voice's limit while a computer's sound goes with it, so that music still sounds like music. */
export const SOUND_SHARING_BITRATE = 96_000;
/** A computer's sound is taken as it plays: these are for a voice at a microphone, and work on a film or music too unless told not to. */
const UNPROCESSED = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** What the browser's picker is asked for; `restricts`: it can leave this page's own sound out of what it captures. */
export function pickerOptions(restricts: boolean): DisplayMediaStreamOptions {
  // Their own voice must not come back to them: Gom's sound is left out of the capture, or else only a tab's sound is offered.
  const sound: PickerOptions = restricts
    ? { audio: { ...UNPROCESSED, restrictOwnAudio: true } as MediaTrackConstraints, systemAudio: 'include' }
    : { audio: { ...UNPROCESSED }, systemAudio: 'exclude', windowAudio: 'exclude' };
  const all: PickerOptions = { video: true, ...sound, selfBrowserSurface: 'exclude' };
  return all;
}

export function createCallScreenShare(deps: ScreenDeps): CallScreenShare {
  let slot: VideoSlot | null = null;
  let voice: { sender: AudioSender; mic: MediaStreamTrack } | null = null;
  let mixed: Mix | null = null;
  let possible: boolean | null = null;
  let picking = false;
  let nothingShared = false;
  let soundLost = false;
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

  async function limitVoice(bps: number | null): Promise<void> {
    const parameters = voice!.sender.getParameters();
    for (const encoding of parameters.encodings ?? []) {
      if (bps === null) delete encoding.maxBitrate;
      else encoding.maxBitrate = bps;
    }
    await voice!.sender.setParameters(parameters).catch(() => undefined);
  }

  /** Puts the computer's sound in with the voice; where the browser cannot, the screen goes without it. */
  async function addSound(computer: MediaStreamTrack): Promise<void> {
    try {
      mixed = deps.mix(voice!.mic, computer);
      await voice!.sender.replaceTrack(mixed.track);
    } catch {
      mixed?.close();
      mixed = null;
      return;
    }
    await limitVoice(SOUND_SHARING_BITRATE);
    // Unplugged headphones or a changed output can end the capture's sound, and the picture goes on: the sharer is told.
    computer.onended = () => { if (mixed !== null) { soundLost = true; deps.changed(); } };
  }

  async function removeSound(): Promise<void> {
    const was = mixed;
    if (was === null || voice === null) return;
    mixed = null;
    await voice.sender.replaceTrack(voice.mic).catch(() => undefined);
    await limitVoice(null);
    was.close();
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
    const [computer] = stream.getAudioTracks();
    if (computer !== undefined) await addSound(computer);
    if (released) return;
    // Sharp text first, sound or not: a tab comes with its sound ticked, and favouring motion lowered the resolution until text blurred.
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
    await removeSound();
    await deps.tell(false);
  }

  function stop(): void {
    if (capture === null) return;
    drop();
    deps.changed();
    run(unsend);
  }

  function use(to: VideoSlot, sender: AudioSender, mic: MediaStreamTrack): void {
    slot = to;
    voice = { sender, mic };
    theirs = deps.picture(to.receiver.track);
  }

  return {
    get possible() { return possible; },
    get sharing() { return capture !== null; },
    get problem() { return problem; },
    get nothingShared() { return nothingShared; },
    get soundLost() { return soundLost && capture !== null; },
    get theirs() { return peerOn ? theirs : null; },
    offered(peer, sound, mic, can) {
      possible = can;
      if (can) use(peer.addTransceiver('video', { direction: 'sendrecv' }), sound, mic);
    },
    answering(peer, sound, mic, can) {
      const second = can ? peer.getTransceivers().filter((t) => t.receiver.track.kind === 'video')[1] : undefined;
      possible = second !== undefined;
      if (second === undefined) return;
      second.direction = 'sendrecv';
      use(second, sound, mic);
    },
    start() {
      if (released || slot === null || picking || capture !== null) return;
      problem = null;
      nothingShared = false;
      soundLost = false;
      picking = true;
      deps.changed();
      void deps.display(pickerOptions(deps.restrictsOwnAudio())).then((stream) => {
        picking = false;
        const [track] = stream.getVideoTracks();
        if (released || track === undefined) { stopTracks(stream); return; }
        capture = stream;
        track.onended = () => { if (capture === stream) stop(); };
        deps.changed();
        run(() => send(stream));
      }, () => {
        picking = false;
        nothingShared = true;
        deps.changed();
      });
    },
    stop,
    forgetNothing() {
      if (!nothingShared && problem === null) return;
      nothingShared = false;
      problem = null;
      deps.changed();
    },
    peerScreen(on) {
      peerOn = on;
      if (on) nothingShared = false;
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
      mixed?.close();
      mixed = null;
      slot = null;
      theirs = null;
    },
  };
}
