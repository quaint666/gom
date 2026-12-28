/** Who is talking in a room, for the ring round their picture: the loudness of one sound stream, looked at when asked. */
export interface Meter { loud(): boolean; close(): void }

/** Louder than this (the root mean square of the wave, 0 to 1) is somebody talking rather than the room's hiss. */
const TALKING = 0.04;

let context: AudioContext | null = null;

export function meter(stream: MediaStream): Meter {
  context ??= new AudioContext();
  // Made after the microphone's question, so maybe not inside a click: a browser may start it suspended.
  void context.resume().catch(() => undefined);
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const wave = new Float32Array(analyser.fftSize);
  return {
    loud() {
      analyser.getFloatTimeDomainData(wave);
      return Math.sqrt(wave.reduce((sum, x) => sum + x * x, 0) / wave.length) > TALKING;
    },
    close: () => source.disconnect(),
  };
}
