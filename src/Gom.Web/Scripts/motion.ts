/**
 * Things that leave the screen, moving out instead of vanishing: a menu or a dialog dismissed, the information panel closed. What comes in is
 * CSS's (Styles/50-motion.css, under prefers-reduced-motion: no-preference). None of it runs when the device asks for less motion, nor
 * where the browser cannot animate an element (then it goes at once, as before). A phone's conversation opening and closing is slideThread.
 */

export const motionAllowed = (): boolean => typeof matchMedia !== 'function' || !matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Plays `frames` on `el` for `ms`, then runs `done`, which draws the page without it. The animation is then let go, so an element
 * kept and shown again later is not left where it ended.
 */
export function leave(el: Element | null, frames: Keyframe[], ms: number, done: () => void): void {
  const target = el as (HTMLElement & { animate?: HTMLElement['animate'] }) | null;
  if (target === null || typeof target.animate !== 'function' || !motionAllowed()) { done(); return; }
  const animation = target.animate(frames, { duration: ms, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' });
  let ran = false;
  const finish = () => { if (ran) return; ran = true; done(); animation.cancel(); };
  animation.finished.then(finish, finish);
}

/**
 * A menu dismissed (Escape, a tap on its shade, "Đóng"): on a phone its sheet slides down, on a computer it shrinks a little and fades,
 * and the shade fades with it; then `done` closes it. `scope` holds the menu and its shade.
 */
export function dismissMenu(scope: ParentNode | null, done: () => void): void {
  const pop = scope?.querySelector('.menu, .gearmenu') ?? null;
  const shade = scope?.querySelector<HTMLElement>('.scrim') ?? null;
  const sheet = typeof matchMedia === 'function' && !matchMedia('(hover: hover) and (pointer: fine) and (min-width: 600px)').matches && pop?.classList.contains('menu') === true;
  if (shade !== null && pop !== null && typeof shade.animate === 'function' && motionAllowed()) shade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: sheet ? 180 : 100, fill: 'forwards' });
  leave(pop, sheet ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], sheet ? 180 : 100, done);
}

/**
 * A dialog dismissed (Escape, a tap on its shade, ✕): on a phone its sheet slides down, on a computer it shrinks a little and fades, and
 * the shade fades with it; then `done` closes it. A dialog that is already closed (the browser's own Escape got there first) goes at once.
 */
export function dismissDialog(dialog: Element | null, done: () => void): void {
  const el = dialog as HTMLDialogElement | null;
  if (el === null || el.open !== true || !motionAllowed()) { done(); return; }
  const sheet = typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;
  const ms = sheet ? 180 : 120;
  try { el.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards', pseudoElement: '::backdrop' }); } catch { /* a browser that cannot animate the shade just leaves it */ }
  leave(el, sheet ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], ms, done);
}

/**
 * A phone's conversation opening from the list, or going back to it: the browser takes a picture of the page, `change` draws the
 * new page, and the picture slides (a view transition; the rules are in Styles/50-motion.css). Your own bubbles are never under a
 * transform, which would end the gradient's fixed background (--mine). On a wide screen, for less motion, or where the browser has
 * no view transitions, `change` just runs.
 */
export function slideThread(direction: 'in' | 'out', change: () => void): void {
  const doc = document as Document & { startViewTransition?: (update: () => void) => { ready: Promise<unknown>; finished: Promise<unknown> } };
  if (typeof matchMedia !== 'function' || !matchMedia('(max-width: 899.98px)').matches || !motionAllowed() || typeof doc.startViewTransition !== 'function') { change(); return; }
  const root = document.documentElement;
  root.dataset.slide = direction;
  const clear = () => { if (root.dataset.slide === direction) delete root.dataset.slide; };
  const transition = doc.startViewTransition(change);
  transition.ready.catch(() => undefined);   // a transition the browser skips (the page is hidden) still runs `change`
  transition.finished.then(clear, clear);
}

/** The information page on a phone going back to the thread: it only fades, as it came in. On a wide screen there is none. */
export function leaveSheet(page: Element | null, done: () => void): void {
  if (typeof matchMedia !== 'function' || !matchMedia('(max-width: 1199.98px)').matches) { done(); return; }
  leave(page, [{ opacity: 1 }, { opacity: 0 }], 150, done);
}

/** A part opening in place rises a little as it fades in (UX-43: closing is the same, backwards). */
const FOLD: Keyframe[] = [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }];
const FOLD_MS = 150;

/**
 * Every fold under `root` (a `<details>`) opens and closes with a motion. It stays open while it moves out; a press meanwhile keeps
 * it. Where nothing may or can move, the browser does it at once, as before.
 */
export function foldMotion(root: HTMLElement | Document): void {
  const closing = new WeakMap<Element, Animation[]>();
  const play = (details: Element, frames: Keyframe[], fill: FillMode): Animation[] => [...details.children]
    .filter((c) => c.tagName !== 'SUMMARY' && typeof (c as HTMLElement).animate === 'function')
    .map((c) => (c as HTMLElement).animate(frames, { duration: FOLD_MS, easing: 'cubic-bezier(.2, .7, .2, 1)', fill }));
  root.addEventListener('click', (e) => {
    const summary = (e.target as Element | null)?.closest?.('summary');
    const details = summary?.parentElement as HTMLDetailsElement | null | undefined;
    if (!details || details.tagName !== 'DETAILS' || e.defaultPrevented || !motionAllowed()) return;
    const leaving = closing.get(details);
    if (leaving !== undefined) {
      e.preventDefault();
      closing.delete(details);
      for (const a of leaving) a.cancel();
      return;
    }
    e.preventDefault();
    if (!details.open) { details.open = true; play(details, FOLD, 'none'); return; }
    const out = play(details, [...FOLD].reverse(), 'forwards');
    closing.set(details, out);
    const shut = () => {
      if (closing.get(details) !== out) return;
      closing.delete(details);
      details.open = false;
      for (const a of out) a.cancel();
    };
    void Promise.all(out.map((a) => a.finished)).then(shut, shut);
  });
}
