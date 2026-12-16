/** How long to wait before each new try after a failure, in milliseconds; the last step repeats for as long as it goes on failing. */
export const RETRY_STEPS: readonly number[] = [1_000, 5_000, 15_000, 60_000];
/** A page that stays up this long has recovered: the next failure starts again from the first step. */
export const STABLE_MS = 60_000;
/** Chromium's code for a load that was replaced by another one (a redirect, a click while loading): not a failure. */
export const ABORTED = -3;

export interface RecoveryDeps {
  /** Loads the server's page in the window. */
  load(): void;
  /** Shows the app's own "cannot reach the server" page in its place. */
  showOffline(): void;
  setTimer?(callback: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export interface Recovery {
  /** The page's process ended (`reason` is Electron's: `clean-exit`, `crashed`, `oom`, `killed`...). */
  renderGone(reason: string): void;
  /** A load failed. Only the window's own page counts, and not one that another load replaced. */
  loadFailed(code: number, mainFrame: boolean): void;
  /** The page loaded. */
  loaded(): void;
  stop(): void;
}

/**
 * Brings the window back by itself. Without this a page whose process was killed (the system's memory killer, say) is a blank window
 * that nothing ever fills again, and so is a window opened while the server is down. Tries again after a growing wait, so a server
 * that stays down, or a page that keeps dying, is asked about once a minute, not many times a second.
 */
export function createRecovery(deps: RecoveryDeps): Recovery {
  const set = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clear = deps.clearTimer ?? ((handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); });
  let step = 0;
  let retrying: unknown = null;
  let stable: unknown = null;

  const forgetStable = (): void => { if (stable !== null) { clear(stable); stable = null; } };
  const retry = (): void => {
    if (retrying !== null) return;
    const wait = RETRY_STEPS[Math.min(step, RETRY_STEPS.length - 1)] ?? 60_000;
    step++;
    retrying = set(() => { retrying = null; deps.load(); }, wait);
  };

  return {
    renderGone(reason) {
      forgetStable();
      if (reason !== 'clean-exit') retry();
    },
    loadFailed(code, mainFrame) {
      if (!mainFrame || code === ABORTED) return;
      forgetStable();
      deps.showOffline();
      retry();
    },
    loaded() {
      forgetStable();
      stable = set(() => { stable = null; step = 0; }, STABLE_MS);
    },
    stop() {
      forgetStable();
      if (retrying !== null) { clear(retrying); retrying = null; }
    },
  };
}
