import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABORTED, AWAY_STATUSES, RETRY_STEPS, STABLE_MS, createRecovery } from '../src/recovery.js';

function setup() {
  const calls: string[] = [];
  const waits: number[] = [];
  const recovery = createRecovery({ load: () => calls.push('load'), showOffline: (wait) => { calls.push('offline'); waits.push(wait); }, now: () => Date.now() });
  return { recovery, calls, waits };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('createRecovery: the waits', () => {
  it('PLT-20, PLT-5: tries again after 1, 5, 15 and then every 60 seconds', () => {
    expect(RETRY_STEPS).toEqual([1_000, 5_000, 15_000, 60_000]);
  });
});

describe('createRecovery: a page whose process is gone', () => {
  it('PLT-20: is loaded again after the first wait, for a crash, an out-of-memory kill or a kill', async () => {
    for (const reason of ['crashed', 'oom', 'killed', 'abnormal-exit', 'launch-failed']) {
      const { recovery, calls } = setup();
      recovery.renderGone(reason);
      await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]! - 1);
      expect(calls, reason).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls, reason).toEqual(['load']);
    }
  });
  it('PLT-20: is left alone when the process ended cleanly', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('clean-exit');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
  it('PLT-20: waits longer each time it keeps dying, and never more than the last step', async () => {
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
  it('PLT-20: asks only once when it is told twice before the wait is over', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual(['load']);
  });
});

describe('createRecovery: a server that cannot be reached', () => {
  it('PLT-20: shows the app\'s own page at once and tries the server again', async () => {
    const { recovery, calls } = setup();
    recovery.loadFailed(-102, true);   // connection refused
    expect(calls).toEqual(['offline']);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    expect(calls).toEqual(['offline', 'load']);
  });
  it('PLT-20: ignores a load that another load replaced, and a failure of a part of the page', async () => {
    const { recovery, calls } = setup();
    recovery.loadFailed(ABORTED, true);
    recovery.loadFailed(-102, false);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
  it('PLT-20: keeps asking about once a minute while the server stays down', async () => {
    const { recovery, calls } = setup();
    for (let i = 0; i < 8; i++) {
      recovery.loadFailed(-105, true);
      await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)!);
    }
    expect(calls.filter((c) => c === 'load')).toHaveLength(8);
  });
});

describe('createRecovery: when it counts as recovered', () => {
  it('PLT-20: starts again from the first wait after the page has stayed up for a while', async () => {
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
  it('PLT-20: a page that came up and died does not count as having stayed up once the minute is over', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    recovery.loaded();
    recovery.renderGone('crashed');   // the second wait, 5 seconds, is on
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[1]!);
    recovery.loadFailed(-105, true);   // and the third, 15 seconds
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[2]!);
    recovery.loadFailed(-105, true);   // a minute after the page came up it is long gone: the next wait is the fourth
    calls.length = 0;
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[3]! - 1);
    expect(calls.filter((c) => c === 'load')).toEqual([]);
    recovery.loadFailed(-105, true);
    await vi.advanceTimersByTimeAsync(1);
    recovery.loadFailed(-105, true);
    calls.length = 0;
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    expect(calls).toEqual([]);
  });

  it('PLT-20: does not start again from the first wait when the page dies soon after it loaded', async () => {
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
  // no requirement: stopping when the window closes
  it('does nothing more once stopped', async () => {
    const { recovery, calls } = setup();
    recovery.renderGone('crashed');
    recovery.stop();
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
});

describe('createRecovery: a server that answers that it is away', () => {
  it('PLT-20: counts 502, 503, 504 and 530 as a failure: the app\'s page is shown, with the wait, and the page is loaded again after it', async () => {
    expect(AWAY_STATUSES).toEqual([502, 503, 504, 530]);
    for (const status of AWAY_STATUSES) {
      const { recovery, calls, waits } = setup();
      recovery.answered(status);
      expect(calls, String(status)).toEqual(['offline']);
      expect(waits[0], String(status)).toBe(RETRY_STEPS[0]);
      await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
      expect(calls, String(status)).toEqual(['offline', 'load']);
    }
  });
  it('PLT-20: leaves every other answer alone', async () => {
    const { recovery, calls } = setup();
    for (const status of [200, 204, 301, 302, 401, 403, 404, 500]) recovery.answered(status);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual([]);
  });
  it('PLT-20: does not count the proxy\'s error page as loaded, so the waits keep growing while the server stays away', async () => {
    const { recovery, calls, waits } = setup();
    for (let i = 0; i < RETRY_STEPS.length; i++) {
      recovery.answered(530);
      recovery.loaded();   // the error page "finishes loading" after it was answered
      await vi.advanceTimersByTimeAsync(STABLE_MS + RETRY_STEPS[i]!);
    }
    expect(waits).toEqual([...RETRY_STEPS]);
    expect(calls.filter((c) => c === 'load')).toHaveLength(RETRY_STEPS.length);
  });
  it('PLT-20: counts the server\'s page as loaded once it answers properly again', async () => {
    const { recovery, waits } = setup();
    recovery.answered(530);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS[0]!);
    recovery.answered(200);
    recovery.loaded();
    await vi.advanceTimersByTimeAsync(STABLE_MS);   // stable: the next failure starts from the first wait again
    recovery.answered(530);
    expect(waits).toEqual([RETRY_STEPS[0], RETRY_STEPS[0]]);
  });
  it('PLT-20: tells the page the time that is left when a failure comes while a wait is already running', async () => {
    const { recovery, waits } = setup();
    recovery.loadFailed(-102, true);
    await vi.advanceTimersByTimeAsync(300);
    recovery.answered(530);
    expect(waits).toEqual([RETRY_STEPS[0], RETRY_STEPS[0]! - 300]);
  });
});

describe('createRecovery: trying now', () => {
  it('PLT-20: loads the page at once and cancels the wait, so it is not loaded twice', async () => {
    const { recovery, calls } = setup();
    recovery.loadFailed(-102, true);
    recovery.retryNow();
    expect(calls).toEqual(['offline', 'load']);
    await vi.advanceTimersByTimeAsync(RETRY_STEPS.at(-1)! * 2);
    expect(calls).toEqual(['offline', 'load']);
  });
  it('PLT-20: loads the page when nothing was waiting', () => {
    const { recovery, calls } = setup();
    recovery.retryNow();
    expect(calls).toEqual(['load']);
  });
  it('PLT-20: keeps the next wait growing when the try fails again', async () => {
    const { recovery, waits } = setup();
    recovery.loadFailed(-102, true);
    recovery.retryNow();
    recovery.loadFailed(-102, true);
    expect(waits).toEqual([RETRY_STEPS[0], RETRY_STEPS[1]]);
  });
});
