/**
 * The video half of one call (docs/voice-calls.md, 2c): your camera, their picture, and the call's video slot. The slot is made with the
 * first offer and stays, so a camera goes on or off by putting a track on it or taking it off, with no new offer. Nothing is filmed
 * before the call is dialled or answered, or while it is minimised or the page is hidden.
 */

/** The part of an RTCRtpTransceiver a call uses, so tests can stand in for it. */
export interface VideoSlot {
  direction: RTCRtpTransceiverDirection;
  readonly sender: Pick<RTCRtpSender, 'replaceTrack' | 'getParameters' | 'setParameters'>;
  readonly receiver: { readonly track: MediaStreamTrack };
}

export interface VideoPeer {
  addTransceiver(kind: 'video', init: RTCRtpTransceiverInit): VideoSlot;
  getTransceivers(): readonly VideoSlot[];
}

export type Facing = 'user' | 'environment';

export interface VideoDeps {
  /** The camera facing this way; rejects when the person refuses it or there is none. */
  camera(facing: Facing): Promise<MediaStream>;
  /** A stream of this one track, for a video element. */
  picture(track: MediaStreamTrack): MediaStream;
  /** How many cameras there are; asked once one is open, as browsers only count them after the person allows it. */
  cameras(): Promise<number>;
  /** Tells the server, once the call is answered. */
  tell(on: boolean): void;
  /** Something the screen shows changed. */
  changed(): void;
}

/** What goes out at most (720p; WebRTC lowers it on a weak network). */
export const VIDEO_MAX_BITRATE = 1_500_000;
/** The camera's limit while your screen goes out too (docs/voice-calls.md, 2e). */
export const CAMERA_WHILE_SHARING = 500_000;

export interface CallVideo {
  /** Whether the call can carry a picture; null until its connection is made. */
  readonly possible: boolean | null;
  /** Whether you want your camera on (it may be paused). */
  readonly wanted: boolean;
  /** The camera was refused or could not be opened. */
  readonly refused: boolean;
  /** The camera stopped by itself: unplugged, or taken by another program. */
  readonly lost: boolean;
  /** There is another camera to switch to. */
  readonly several: boolean;
  /** Your own picture while your camera is on. */
  readonly mine: MediaStream | null;
  readonly front: boolean;
  /** Their picture while their camera is on. */
  readonly theirs: MediaStream | null;
  /** The caller's side: the slot goes into the first offer. */
  offered(peer: VideoPeer, sound: MediaStream, possible: boolean): void;
  /** The person called: after their offer is set, before the answer is made. */
  answering(peer: VideoPeer, possible: boolean): void;
  want(on: boolean): void;
  flip(): void;
  pause(on: boolean): void;
  answered(): void;
  peerCamera(on: boolean): void;
  /** Says again that your camera is on: the server keeps that in memory only, and a restart forgets it. */
  tellAgain(): void;
  /** The camera trouble has been said for long enough. */
  forgetTrouble(): void;
  /** A lower limit for your picture for now; null: the usual one. */
  limit(bps: number | null): void;
  release(): void;
}

export function createCallVideo(deps: VideoDeps): CallVideo {
  let slot: VideoSlot | null = null;
  let possible: boolean | null = null;
  let wanted = false;
  let paused = false;
  let refused = false;
  let lost = false;
  let several = false;
  let facing: Facing = 'user';
  let camera: MediaStream | null = null;
  let cameraFacing: Facing = 'user';
  let mine: MediaStream | null = null;
  let theirs: MediaStream | null = null;
  let peerOn = false;
  let answered = false;
  let told = false;
  let released = false;
  let lowered: number | null = null;
  /** Camera changes run one at a time, so a quick off and on cannot leave two cameras open. */
  let queue: Promise<void> = Promise.resolve();

  const stop = (stream: MediaStream | null) => { for (const t of stream?.getTracks() ?? []) t.stop(); };

  function report(): void {
    const on = camera !== null;
    if (!answered || released || on === told) return;
    told = on;
    deps.tell(on);
  }

  async function applyLimit(): Promise<void> {
    if (slot === null) return;
    const parameters = slot.sender.getParameters();
    for (const encoding of parameters.encodings ?? []) encoding.maxBitrate = lowered ?? VIDEO_MAX_BITRATE;
    // Before the connection is agreed some browsers refuse this; it is set again once they answer.
    await slot.sender.setParameters(parameters).catch(() => undefined);
  }

  /** Makes the camera and the slot match what is wanted now. */
  async function apply(): Promise<void> {
    const want = wanted && !paused && !released && slot !== null;
    if (camera !== null && (!want || cameraFacing !== facing)) {
      // The old camera goes first: phones cannot always hold both.
      stop(camera);
      camera = null;
      mine = null;
      if (!want) await slot?.sender.replaceTrack(null).catch(() => undefined);
    }
    if (want && camera === null) {
      const asked = facing;
      try {
        const stream = await deps.camera(asked);
        if (released) { stop(stream); return; }
        camera = stream;
        cameraFacing = asked;
        const [track] = stream.getVideoTracks();
        await slot!.sender.replaceTrack(track!);
        mine = deps.picture(track!);
        await applyLimit();
        track!.onended = () => { if (camera !== stream) return; lost = true; wanted = false; run(); };
        several = await deps.cameras().then((n) => n > 1, () => false);
      } catch {
        stop(camera);
        camera = null;
        mine = null;
        wanted = false;
        refused = true;
      }
    }
    report();
    deps.changed();
  }

  const run = () => { queue = queue.then(apply); };

  return {
    get possible() { return possible; },
    get wanted() { return wanted; },
    get refused() { return refused; },
    get lost() { return lost; },
    get several() { return several; },
    get mine() { return mine; },
    get front() { return cameraFacing === 'user'; },
    get theirs() { return peerOn ? theirs : null; },
    offered(peer, sound, can) {
      possible = can;
      if (!can) { wanted = false; return; }
      slot = peer.addTransceiver('video', { direction: 'sendrecv', streams: [sound] });
      theirs = deps.picture(slot.receiver.track);
      run();
    },
    answering(peer, can) {
      slot = can ? peer.getTransceivers().find((t) => t.receiver.track.kind === 'video') ?? null : null;
      possible = slot !== null;
      if (slot === null) { wanted = false; return; }
      slot.direction = 'sendrecv';
      theirs = deps.picture(slot.receiver.track);
      run();
    },
    want(on) { wanted = on; if (on) { refused = false; lost = false; } deps.changed(); run(); },
    flip() { facing = facing === 'user' ? 'environment' : 'user'; run(); },
    pause(on) { if (paused === on) return; paused = on; run(); },
    answered() {
      answered = true;
      queue = queue.then(async () => { await applyLimit(); report(); });
    },
    peerCamera(on) { peerOn = on; deps.changed(); },
    tellAgain() { queue = queue.then(() => { told = false; report(); }); },
    forgetTrouble() { if (!refused && !lost) return; refused = false; lost = false; deps.changed(); },
    limit(bps) { lowered = bps; queue = queue.then(applyLimit); },
    release() {
      released = true;
      stop(camera);
      camera = null;
      mine = null;
      theirs = null;
      slot = null;
    },
  };
}
