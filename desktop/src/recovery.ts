/** How long to wait before each new try after a failure, in milliseconds; the last step repeats for as long as it goes on failing. */
export const RETRY_STEPS: readonly number[] = [1_000, 5_000, 15_000, 60_000];
/** A page that stays up this long has recovered: the next failure starts again from the first step. */
export const STABLE_MS = 60_000;
/** Chromium's code for a load that was replaced by another one (a redirect, a click while loading): not a failure. */
export const ABORTED = -3;

/** What a proxy or the server itself says when the server is not there (Cloudflare says 530 with its tunnel down, 502 with the app down). */
export const AWAY_STATUSES: readonly number[] = [502, 503, 504, 530];

export interface RecoveryDeps {
  /** Loads the server's page in the window. */
  load(): void;
  /** Shows the app's own "cannot reach the server" page in its place; it is told the milliseconds until the next try. */
  showOffline(waitMs: number): void;
  setTimer?(callback: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  now?(): number;
}

export interface Recovery {
  /** The page's process ended (`reason` is Electron's: `clean-exit`, `crashed`, `oom`, `killed`...). */
  renderGone(reason: string): void;
  /** A load failed. Only the window's own page counts, and not one that another load replaced. */
  loadFailed(code: number, mainFrame: boolean): void;
  /** The server answered the window's page with this status (the main frame). An answer that says it is away is a failure, like a refused connection. */
  answered(status: number): void;
  /** The page loaded. An answer that said the server is away does not count. */
  loaded(): void;
  /** Try now (the person asked, or the network is back): the wait is over. */
  retryNow(): void;
  stop(): void;
}

/**
 * Brings the window back by itself. Without this a page whose process was killed (the system's memory killer, say) is a blank window
 * that nothing ever fills again, and so is a window opened while the server is down. Tries again after a growing wait, so a server
 * that stays down, or a page that keeps dying, is asked about once a minute, not many times a second.
 */
export function createRecovery(deps: RecoveryDeps): Recovery {
  const now = deps.now ?? Date.now;
  const set = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clear = deps.clearTimer ?? ((handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); });
  let step = 0;
  let retrying: unknown = null;
  let stable: unknown = null;
  /** When the wait in progress ends (ms since the epoch), so the page shown can count down to it. */
  let due = 0;
  /** The last answer said the server is away: the page that came is the proxy's error page, not the server's. */
  let away = false;

  const forgetStable = (): void => { if (stable !== null) { clear(stable); stable = null; } };
  const retry = (): void => {
    if (retrying !== null) return;
    const wait = RETRY_STEPS[Math.min(step, RETRY_STEPS.length - 1)] ?? 60_000;
    step++;
    due = now() + wait;
    retrying = set(() => { retrying = null; deps.load(); }, wait);
  };
  /** The window cannot show the server: the wait is started (if none is) and the app's own page says how long it is. */
  const failed = (): void => {
    forgetStable();
    retry();
    deps.showOffline(Math.max(0, due - now()));
  };

  return {
    renderGone(reason) {
      forgetStable();
      if (reason !== 'clean-exit') retry();
    },
    loadFailed(code, mainFrame) {
      if (!mainFrame || code === ABORTED) return;
      away = false;
      failed();
    },
    answered(status) {
      away = AWAY_STATUSES.includes(status);
      if (away) failed();
    },
    loaded() {
      if (away) return;
      forgetStable();
      stable = set(() => { stable = null; step = 0; }, STABLE_MS);
    },
    retryNow() {
      if (retrying !== null) { clear(retrying); retrying = null; }
      deps.load();
    },
    stop() {
      forgetStable();
      if (retrying !== null) { clear(retrying); retrying = null; }
    },
  };
}
