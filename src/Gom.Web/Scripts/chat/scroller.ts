import type { Thread } from './store.js';

/** How near the end of the conversation still counts as reading its newest message. */
const NEAR_END_PX = 80;
/** How long after the last scroll step the reader is taken to have stopped. */
const STILL_MS = 150;

export interface Scroller {
  /** The newest message is on screen, or close to it. */
  nearEnd(): boolean;
  /** To the newest at the next drawing, whatever else has changed: the person asked for it. */
  toEnd(): void;
  /** Older messages are about to be put above: at the next drawing, what is being read stays where it is. */
  keepPlace(): void;
  /** Scrolls the message list, and only it, so that `el` is at its top or in its middle (as far as the list can go). */
  within(box: HTMLElement, el: HTMLElement, where: 'start' | 'center'): void;
  /** The page was drawn: puts the conversation where it should be. */
  drawn(id: string, t: Thread): void;
  /** The reader, or the page, moved the list: notes whether they are at the end. `stopped` runs once they rest there after coming back. */
  scrolled(t: Thread, box: HTMLElement, stopped: () => void): void;
}

/**
 * The one owner of where the conversation is scrolled to. It moves the list only when something changed that calls for it (another
 * conversation, a newer message, a size), or when asked: a drawing for any other reason leaves a finger's fling alone.
 */
export function createScroller(root: HTMLElement, timer: { set(fn: () => void, ms: number): number; clear(id: number): void }): Scroller {
  const list = (): HTMLElement | null => root.querySelector<HTMLElement>('.msgs');
  /** What the list was when last looked at. A change to any of it is a reason to follow the newest message again. */
  let seen: { box: HTMLElement; id: string; newest: string; height: number; client: number } | null = null;
  let asked = false;
  let anchor: number | null = null;
  let resting: number | null = null;
  let afterRest: (() => void) | null = null;

  const fromEnd = (box: HTMLElement): number => box.scrollHeight - box.scrollTop - box.clientHeight;
  const end = (box: HTMLElement): void => { box.scrollTop = box.scrollHeight; };

  /** The list got shorter (the keyboard, a growing message field): someone reading the newest messages keeps them in view. */
  const resized = (): void => {
    const box = list();
    if (box === null || seen === null || box !== seen.box) return;
    const shrunk = seen.client - box.clientHeight;
    if (seen.client > 0 && shrunk > 0 && fromEnd(box) < NEAR_END_PX + shrunk) end(box);
    seen.client = box.clientHeight;
    seen.height = box.scrollHeight;
  };
  addEventListener('resize', resized);
  window.visualViewport?.addEventListener('resize', resized);
  // The message field growing shrinks the list with no drawing and no window resize.
  const watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;

  function within(box: HTMLElement, el: HTMLElement, where: 'start' | 'center'): void {
    // Not scrollIntoView: when the list cannot scroll that far, that also scrolls the page around it, and the header goes off the screen.
    const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, where === 'start' ? offset : offset - (box.clientHeight - el.offsetHeight) / 2);
  }

  function place(box: HTMLElement, t: Thread, changed: boolean): void {
    if (anchor !== null) { box.scrollTop += box.scrollHeight - anchor; anchor = null; return; }
    if (t.jump) {
      // The first unread message is where reading starts. It can be drawn only once the history is here.
      const divider = box.querySelector<HTMLElement>('.newdiv');
      // Where the end is in view from there (a short chat cannot scroll at all, and says nothing of it), nothing is below.
      if (divider !== null) { t.jump = false; within(box, divider, 'start'); t.stick = box.clientHeight > 0 && fromEnd(box) < NEAR_END_PX; return; }
      if (t.loaded) t.jump = false;   // the first unread one is further back than what was loaded: read from the end
    }
    if (t.stick && (changed || asked)) end(box);
  }

  return {
    nearEnd: () => { const box = list(); return box !== null && fromEnd(box) < NEAR_END_PX; },
    toEnd: () => { asked = true; },
    keepPlace: () => { anchor = list()?.scrollHeight ?? null; },
    within,
    drawn(id, t) {
      const box = list();
      if (box === null) { seen = null; return; }
      const last = t.pending[t.pending.length - 1] ?? t.messages[t.messages.length - 1];
      const newest = last?.id ?? '';
      const changed = seen === null || seen.box !== box || seen.id !== id || seen.newest !== newest
        || seen.height !== box.scrollHeight || seen.client !== box.clientHeight;
      if (seen?.box !== box) { watcher?.disconnect(); watcher?.observe(box); }
      place(box, t, changed);
      asked = false;
      seen = { box, id, newest, height: box.scrollHeight, client: box.clientHeight };
    },
    scrolled(t, box, stopped) {
      const was = t.stick;
      t.stick = fromEnd(box) < NEAR_END_PX;
      if (!t.stick) { afterRest = null; if (resting !== null) timer.clear(resting); resting = null; return; }
      // Each step of a fling starts the wait again, so nothing is taken from under a finger or its momentum.
      if (!was) afterRest = stopped;
      if (afterRest === null) return;
      if (resting !== null) timer.clear(resting);
      resting = timer.set(() => { resting = null; const run = afterRest; afterRest = null; run?.(); }, STILL_MS);
    },
  };
}
