/** How long the connection has to be gone before the bar says so: a quick reconnect then never flashes it and pushes the list (PLT-5). */
export const OFFLINE_AFTER_MS = 1000;

export interface OfflineBar {
  /** Whether to draw the bar now. Asked on every draw: it starts and stops its own wait from what `offline` says. */
  due(): boolean;
  /** Waits the whole time again: the page is back in view, and what was lost while away may be back in a moment. */
  again(): void;
}

export function createOfflineBar(timer: { set(fn: () => void, ms: number): number; clear(id: number): void }, offline: () => boolean, redraw: () => void): OfflineBar {
  let waiting: number | null = null;
  let shown = false;
  const forget = (): void => {
    if (waiting !== null) timer.clear(waiting);
    waiting = null;
    shown = false;
  };
  return {
    due() {
      if (!offline()) forget();
      else if (!shown && waiting === null) waiting = timer.set(() => { waiting = null; shown = true; redraw(); }, OFFLINE_AFTER_MS);
      return shown;
    },
    again: forget,
  };
}
