/**
 * The screen kept on while a call has something to look at. The browser lets its lock go whenever the page is hidden, so it is asked
 * for again as the page comes back. Undefined where the browser has no wake lock.
 */
export function screenAwake(): ((on: boolean) => void) | undefined {
  const locks = (navigator as { wakeLock?: WakeLock }).wakeLock;
  if (locks === undefined) return undefined;
  let wanted = false;
  let held: WakeLockSentinel | null = null;
  let asking = false;
  async function ask(): Promise<void> {
    if (!wanted || held !== null || asking || document.visibilityState !== 'visible') return;
    asking = true;
    try {
      const lock = await locks!.request('screen');
      if (wanted) {
        held = lock;
        lock.addEventListener('release', () => { if (held === lock) held = null; });
      } else await lock.release();
    } catch {
      // Refused (a phone saving its battery): the screen sleeps as it would have.
    } finally {
      asking = false;
    }
  }
  document.addEventListener('visibilitychange', () => void ask());
  return (on) => {
    wanted = on;
    if (on) { void ask(); return; }
    const lock = held;
    held = null;
    void lock?.release().catch(() => undefined);
  };
}
