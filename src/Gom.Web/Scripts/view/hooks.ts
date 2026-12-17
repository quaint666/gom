import { useLayoutEffect, useRef, useState } from 'preact/hooks';

/**
 * Runs once, as the page is drawn for the first time (before it is painted): the page's first questions to the server go here.
 * A layout effect, not a plain one: it runs in the same step as the drawing, so a test (and a person) sees the same order as before.
 */
export function useOnce(start: () => void): void {
  useLayoutEffect(() => { start(); }, []);
}

/**
 * "An act is under way" for a button or a form: `busy` is what is drawn (the button off), and `start()` is the guard. The guard is a
 * plain flag, not the drawn `busy`: Preact draws a moment after a change, so a second tap in the same instant would still see the old
 * `busy` and send twice. (lit-html drew at once, and a variable was enough.)
 */
export function useBusy(): { busy: boolean; start: () => boolean; stop: () => void } {
  const underWay = useRef(false);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    /** False when an act is already under way: the caller returns. */
    start: () => { if (underWay.current) return false; underWay.current = true; setBusy(true); return true; },
    stop: () => { underWay.current = false; setBusy(false); },
  };
}
