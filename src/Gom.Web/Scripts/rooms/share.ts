import type { ErrorCode } from '../api.js';
import type { Mix } from '../calls/mix.js';
import { pickerOptions, SCREEN_MAX_BITRATE, SOUND_SHARING_BITRATE, type AudioSender } from '../calls/screen.js';
import type { VideoSlot } from '../calls/video.js';

/**
 * Sharing your screen in a room (docs/threads-and-rooms.md, Rooms 5): one capture, sent on every connection's video slot, the upload
 * shared out between those watching, sharpness before frame rate. The server holds whose turn it is, and nothing goes out until it
 * has said the turn is yours. A computer's sound goes out mixed into the voice, as in a call.
 */

/** One connection, as far as sharing uses it. `video` is null until the slot is there (the other side's offer brings it). */
export interface ShareTarget { sound: AudioSender; video: VideoSlot | null }

export interface ShareDeps {
  display(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  restrictsOwnAudio(): boolean;
  mix(mic: MediaStreamTrack, computer: MediaStreamTrack): Mix;
  /** Tells the server; null when it agreed, else why not. */
  tell(on: boolean): Promise<ErrorCode | null>;
  /** The microphone's track, and everyone connected. */
  mic(): MediaStreamTrack;
  targets(): ShareTarget[];
  changed(): void;
}

export function createRoomShare(deps: ShareDeps) {
  let capture: MediaStream | null = null;
  /** The server has said the turn is yours: from here the picture goes out, to whoever comes in later too. */
  let going = false;
  let mixed: Mix | null = null;
  let picking = false;
  let problem: ErrorCode | null = null;
  let nothingShared = false;
  let soundLost = false;
  let released = false;
  let queue: Promise<void> = Promise.resolve();
  const run = (step: () => Promise<void>) => { queue = queue.then(step).catch(() => undefined); };

  const stopTracks = (stream: MediaStream) => { for (const t of stream.getTracks()) t.stop(); };

  function drop(): void {
    if (capture !== null) stopTracks(capture);
    capture = null;
    going = false;
  }

  async function limit(sender: Pick<RTCRtpSender, 'getParameters' | 'setParameters'>, bps: number | null, keepSize = false): Promise<void> {
    const parameters = sender.getParameters();
    if (keepSize) parameters.degradationPreference = 'maintain-resolution';
    for (const encoding of parameters.encodings ?? []) {
      if (bps === null) delete encoding.maxBitrate;
      else encoding.maxBitrate = bps;
    }
    await sender.setParameters(parameters).catch(() => undefined);
  }

  /** Puts what is shared on every connection, each with its share of the upload. */
  async function feed(): Promise<void> {
    if (capture === null || !going) return;
    const [track] = capture.getVideoTracks();
    const all = deps.targets();
    const each = Math.floor(SCREEN_MAX_BITRATE / Math.max(1, all.filter((t) => t.video !== null).length));
    for (const t of all) {
      if (mixed !== null) { await t.sound.replaceTrack(mixed.track).catch(() => undefined); await limit(t.sound, SOUND_SHARING_BITRATE); }
      if (t.video === null) continue;
      await t.video.sender.replaceTrack(track!).catch(() => undefined);
      await limit(t.video.sender, each, true);
    }
  }

  async function send(stream: MediaStream): Promise<void> {
    if (capture !== stream) return;
    const refused = await deps.tell(true);
    if (capture !== stream) return;
    if (refused !== null) {
      problem = refused;
      drop();
      deps.changed();
      if (refused !== 'screen_taken') await deps.tell(false);
      return;
    }
    const [computer] = stream.getAudioTracks();
    if (computer !== undefined) {
      // Where the browser cannot mix, the screen goes without its sound.
      try { mixed = deps.mix(deps.mic(), computer); } catch { mixed = null; }
      computer.onended = () => { if (mixed !== null) { soundLost = true; deps.changed(); } };
    }
    stream.getVideoTracks()[0]!.contentHint = 'detail';
    going = true;
    await feed();
  }

  async function unsend(): Promise<void> {
    const was = mixed;
    mixed = null;
    for (const t of deps.targets()) {
      await t.video?.sender.replaceTrack(null).catch(() => undefined);
      if (was !== null) { await t.sound.replaceTrack(deps.mic()).catch(() => undefined); await limit(t.sound, null); }
    }
    was?.close();
    await deps.tell(false);
  }

  function stop(): void {
    if (capture === null) return;
    drop();
    deps.changed();
    run(unsend);
  }

  return {
    get sharing() { return capture !== null; },
    get problem() { return problem; },
    get nothingShared() { return nothingShared; },
    get soundLost() { return soundLost && capture !== null; },
    /** Call from the click itself: a browser opens its picker only then. */
    start(): void {
      if (released || picking || capture !== null) return;
      problem = null;
      nothingShared = false;
      soundLost = false;
      picking = true;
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
    /** Someone came, went or got their video slot: what goes out is put on again, the upload shared anew. */
    refresh(): void { if (going) run(feed); },
    /** The server may have forgotten who is sharing: says so again. */
    claimAgain(): void {
      const stream = capture;
      if (stream === null) return;
      run(async () => {
        if (capture !== stream || await deps.tell(true) !== 'screen_taken' || capture !== stream) return;
        problem = 'screen_taken';
        stop();
      });
    },
    forget(): void { nothingShared = false; problem = null; },
    release(): void {
      released = true;
      drop();
      mixed?.close();
      mixed = null;
    },
  };
}
