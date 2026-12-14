/**
 * Turning a phone for a shared screen (docs/voice-calls.md, 2f): a browser locks an orientation only while the page is full screen,
 * so it goes full screen first. Its own file, so the call takes a stand-in in tests.
 */
export interface Turner { lock(to: 'landscape' | 'portrait'): Promise<void>; unlock(): void }

/** The DOM types no longer list the lock. */
type Lockable = ScreenOrientation & { lock?(to: 'landscape' | 'portrait'): Promise<void> };

/** Undefined where the browser cannot lock an orientation (iPhone, iPad). */
export function screenTurner(): Turner | undefined {
  const page = document.documentElement;
  const orientation = (typeof screen === 'undefined' ? undefined : screen.orientation) as Lockable | undefined;
  if (typeof page.requestFullscreen !== 'function' || orientation === undefined || typeof orientation.lock !== 'function') return undefined;
  /** Counts the times it was let go: a lock still on its way when that happens is undone, not carried through. */
  let letGo = 0;
  const leave = async (): Promise<void> => {
    if (document.fullscreenElement !== null) await document.exitFullscreen().catch(() => undefined);
  };
  return {
    async lock(to) {
      const before = letGo;
      const wasFull = document.fullscreenElement !== null;
      try {
        if (!wasFull) await page.requestFullscreen();
        if (before !== letGo) { await leave(); return; }
        await orientation.lock!(to);
      } catch {
        // Refused: a page left full screen for nothing would only hide the browser's bars.
        if (!wasFull) await leave();
      }
    },
    unlock() {
      letGo++;
      orientation.unlock();
      void leave();
    },
  };
}
