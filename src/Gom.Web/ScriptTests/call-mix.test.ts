import { afterEach, describe, expect, it, vi } from 'vitest';
import { mixSound } from '../Scripts/calls/mix.js';

afterEach(() => { vi.unstubAllGlobals(); });

describe('the computer’s sound mixed into the voice', () => {
  it('CAL-12: joins both into one track, and lets everything go on close', () => {
    const joined: unknown[] = [];
    const out = { stop: vi.fn() };
    const destination = { stream: { getAudioTracks: () => [out] } };
    const context = {
      createMediaStreamDestination: () => destination,
      createMediaStreamSource: (s: { tracks: unknown[] }) => ({ connect: (to: unknown) => { if (to === destination) joined.push(...s.tracks); } }),
      resume: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };
    vi.stubGlobal('AudioContext', function () { return context; });
    vi.stubGlobal('MediaStream', class { constructor(readonly tracks: unknown[]) {} });
    const mic = { kind: 'mic' } as unknown as MediaStreamTrack;
    const computer = { kind: 'computer' } as unknown as MediaStreamTrack;

    const mix = mixSound(mic, computer);
    expect(mix.track).toBe(out);
    expect(joined).toEqual([mic, computer]);
    expect(context.resume).toHaveBeenCalled();   // a context can start suspended: the voice would go silent
    mix.close();
    expect(out.stop).toHaveBeenCalled();
    expect(context.close).toHaveBeenCalled();
  });
});
