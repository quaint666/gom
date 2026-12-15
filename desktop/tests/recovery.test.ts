import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABORTED, RETRY_STEPS, STABLE_MS, createRecovery } from '../src/recovery.js';

function setup() {
  const calls: string[] = [];
  const recovery = createRecovery({ load: () => calls.push('load'), showOffline: () => calls.push('offline') });
  return { recovery, calls };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('createRecovery: a page whose process is gone', () => {
  it('is loaded again after the first wait, for a crash, an out-of-memory kill or a kill', async () => {
    for (const reason of ['crashed', 'oom', 'killed', 'abnormal-exit', 'launch-failed']) {
      const { recovery, calls } = setup();
      recovery.renderGone(reason);
      await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]! - 1);
      expect(calls, reason).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls, reason).toEqual(['load']);
    }
  });
  it('is left alone when the process ended cleanly', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('clean-exit');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
  it('waits longer each time it keeps dying, and never more than the last step', async () => {
    const { recovery, calls } = setup();
    const waits: number[] = [];
    for (let i = 0; i < RETRY_STEPS.length + 2; i++) {
      calls.length = 0;
      recovery.renderGone('crashed');
      const expected = RETRY_STEPS[Math.min(i, RETRY_STEPS.length - 1)]!;
      await vi.advanceTimersByTimeAsync(expected - 1);
      expect(calls, `try ${i}`).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls, `try ${i}`).toEqual(['load']);
      waits.push(expected);
    }
    expect(waits.at(-1)).toBe(RETRY_STEPS.at(-1));
  });
  it('asks only once when it is told twice before the wait is over', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual(['load']);
  });
});

describe('createRecovery: a server that cannot be reached', () => {
  it('shows the app\'s own page at once and tries the server again', async () => {
    const { recovery, calls } = setup();
    recovery.loadFailed(-102, true);   // connection refused
    expect(calls).toEqual(['offline']);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    expect(calls).toEqual(['offline', 'load']);
  });
  it('ignores a load that another load replaced, and a failure of a part of the page', async () => {
    const { recovery, calls } = setup();
    recovery.loadFailed(ABORTED, true);
    recovery.loadFailed(-102, false);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
  it('keeps asking about once a minute while the server stays down', async () => {
    const { recovery, calls } = setup();
    for (let i = 0; i < 8; i++) {
      recovery.loadFailed(-105, true);
      await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)!);
    }
    expect(calls.filter((c) => c === 'load')).toHaveLength(8);
  });
});

describe('createRecovery: when it counts as recovered', () => {
  it('starts again from the first wait after the page has stayed up for a while', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[1]!);
    calls.length = 0;
    recovery.loaded();
    await vi.advanceTimersByTimeAsync(STABLE_MS);
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    expect(calls).toEqual(['load']);
  });
  it('does not start again from the first wait when the page dies soon after it loaded', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    calls.length = 0;
    recovery.loaded();
    await vi.advanceTimersByTimeAsync(STABLE_MS - 1);
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[1]! - 1);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(['load']);
  });
  it('does nothing more once stopped', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    recovery.stop();
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
});
