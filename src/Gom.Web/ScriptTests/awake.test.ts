import { afterEach, describe, expect, it, vi } from 'vitest';
import { screenAwake } from '../Scripts/calls/awake.js';
import { flush } from './helpers.js';

const fakeLocks = () => {
  const given: { release: ReturnType<typeof vi.fn>; drop(): void }[] = [];
  const request = vi.fn(async () => {
    let dropped = () => {};
    const lock = { release: vi.fn(async () => undefined), drop: () => dropped(), addEventListener: (_: string, fn: () => void) => { dropped = fn; } };
    given.push(lock);
    return lock;
  });
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  return { given, request };
};

afterEach(() => { Reflect.deleteProperty(navigator, 'wakeLock'); });

describe('the screen kept on', () => {
  it('CAL-13: is not offered where the browser has no wake lock', () => {
    expect(screenAwake()).toBeUndefined();
  });

  it('CAL-13: takes one lock while wanted and lets it go after', async () => {
    const locks = fakeLocks();
    const awake = screenAwake()!;
    awake(true);
    awake(true);
    await flush();
    awake(true);
    expect(locks.request).toHaveBeenCalledTimes(1);
    awake(false);
    expect(locks.given[0]!.release).toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));   // coming back to the page takes none again
    await flush();
    expect(locks.request).toHaveBeenCalledTimes(1);
  });

  it('CAL-13: takes it again when the page comes back, the browser having let it go', async () => {
    const locks = fakeLocks();
    const awake = screenAwake()!;
    awake(true);
    await flush();
    locks.given[0]!.drop();
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(locks.request).toHaveBeenCalledTimes(2);
    awake(false);
  });
});
