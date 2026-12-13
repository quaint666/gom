/**
 * A computer's sound joined to the voice (docs/voice-calls.md, 2e): the call keeps its one sound stream, so while a screen is shared
 * with sound, what goes out on it is both, mixed here. A muted microphone only puts silence into the mix.
 */

export interface Mix {
  /** What goes out in the microphone's place. */
  track: MediaStreamTrack;
  close(): void;
}

export const mixSound = (mic: MediaStreamTrack, computer: MediaStreamTrack): Mix => {
  const context = new AudioContext();
  const out = context.createMediaStreamDestination();
  for (const track of [mic, computer]) context.createMediaStreamSource(new MediaStream([track])).connect(out);
  // Made after the picker closed, so not inside a click: a browser may start it suspended.
  void context.resume().catch(() => undefined);
  const [track] = out.stream.getAudioTracks();
  return { track: track!, close: () => { track!.stop(); void context.close().catch(() => undefined); } };
};
