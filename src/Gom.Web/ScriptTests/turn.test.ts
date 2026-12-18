import { afterEach, describe, expect, it, vi } from 'vitest';
import { screenTurner } from '../Scripts/calls/turn.js';

/** A browser with full screen and an orientation lock; jsdom has neither. */
function browser(over: { lock?: (to: string) => Promise<void>; enter?: () => Promise<void> } = {}) {
  const state = { full: null as Element | null };
  const enter = vi.fn(over.enter ?? (async () => { state.full = document.documentElement; }));
  const exit = vi.fn(async () => { state.full = null; });
  const orientation = { lock: vi.fn(over.lock ?? (async () => undefined)), unlock: vi.fn() };
  Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: enter });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => state.full });
  vi.stubGlobal('screen', { orientation });
  return { state, enter, exit, orientation };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  Reflect.deleteProperty(document, 'exitFullscreen');
  Reflect.deleteProperty(document, 'fullscreenElement');
});

describe('screenTurner', () => {
  it('CAL-24: is absent where the page cannot go full screen or cannot lock', () => {
    expect(screenTurner()).toBeUndefined();   // jsdom: neither
    browser();
    vi.stubGlobal('screen', { orientation: {} });
    expect(screenTurner()).toBeUndefined();
  });

  it('CAL-24: goes full screen, then locks', async () => {
    const b = browser();
    await screenTurner()!.lock('landscape');
    expect(b.enter).toHaveBeenCalledTimes(1);
    expect(b.orientation.lock).toHaveBeenCalledWith('landscape');
    await screenTurner()!.lock('portrait');
    expect(b.enter).toHaveBeenCalledTimes(1);   // full screen already
  });

  it('CAL-24: leaves full screen again when the lock is refused', async () => {
    const b = browser({ lock: async () => { throw new Error('NotSupportedError'); } });
    await screenTurner()!.lock('landscape');
    expect(b.exit).toHaveBeenCalledTimes(1);
  });

  it('CAL-24: lets go of the lock and full screen', async () => {
    const b = browser();
    const turner = screenTurner()!;
    await turner.lock('landscape');
    turner.unlock();
    expect(b.orientation.unlock).toHaveBeenCalledTimes(1);
    expect(b.exit).toHaveBeenCalledTimes(1);
  });

  it('CAL-24: does not lock when let go while full screen was still coming', async () => {
    let arrive: () => void = () => undefined;
    const b = browser({ enter: () => new Promise<void>((resolve) => { arrive = () => { b.state.full = document.documentElement; resolve(); }; }) });
    const turner = screenTurner()!;
    const locking = turner.lock('landscape');
    turner.unlock();
    arrive();
    await locking;
    expect(b.orientation.lock).not.toHaveBeenCalled();
    expect(b.exit).toHaveBeenCalledTimes(1);
  });
});
