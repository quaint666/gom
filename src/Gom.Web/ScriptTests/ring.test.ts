/** The call's ringing: it goes on until it is stopped, and then it is silent. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRing } from '../Scripts/calls/ring.js';

function audio() {
  let notes = 0, closed = 0;
  const param = { value: 0, setValueAtTime: () => undefined, linearRampToValueAtTime: () => undefined };
  const make = () => ({
    currentTime: 0, destination: {}, resume: async () => undefined, close: async () => { closed++; },
    createGain: () => ({ gain: param, connect: () => undefined }),
    createOscillator: () => ({ frequency: param, connect: () => undefined, start: () => { notes++; }, stop: () => undefined }),
  });
  return { ring: createRing(make as never), notes: () => notes, closed: () => closed };
}
afterEach(() => { vi.useRealTimers(); });

describe('ringing', () => {
  // no requirement: what a person hears of a call that rings
  it.each(['incoming', 'outgoing'] as const)('%s: comes round again until stopped, and not after', (kind) => {
    vi.useFakeTimers();
    const t = audio();
    t.ring[kind]();
    const first = t.notes();
    expect(first).toBeGreaterThan(0);
    vi.advanceTimersByTime(4000);
    expect(t.notes()).toBeGreaterThan(first);
    t.ring.stop();
    const stopped = t.notes();
    vi.advanceTimersByTime(20_000);
    expect(t.notes()).toBe(stopped);
    expect(t.closed()).toBe(1);
  });
});
