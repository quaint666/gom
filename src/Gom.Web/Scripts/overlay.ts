/**
 * Back closes what is on top. Every open dialog (a question, a card, a sheet), every open menu and the emoji and sticker panel of a chat is
 * one entry of the browser's history,
 * so the browser's Back, a phone's Back and Android's Back (the app's web view goes back) shut it first, and the page behind stays.
 * Closed any other way (its own button, a choice), its entry is taken away again. Nothing else in Gom needs to know: it watches the page.
 *
 * - An overlay is a `dialog[open]`, a `[role="menu"]` or the chat's `[data-picker]` panel in the page; the last two hear Escape. A dialog that closes itself on a pop (the picture viewer, the crop)
 *   is marked `data-own-pop`: it gets its entry, and the pop is left to it.
 * - A page that moves on while an overlay is open (it pushes an address of its own) leaves the overlay's entry behind; a pop that lands
 *   on such an entry steps over it.
 */
const MARK = 'gomOverlay';

interface Entry { el: Element; id: number }

const selector = 'dialog[open], [role="menu"], [data-picker]';
/** What Back shut: it may still be in the page a moment (a menu moving out), and is no overlay any more. */
const shutting = new WeakSet<Element>();

const shut = (el: Element): void => {
  shutting.add(el);
  if (el instanceof HTMLDialogElement) {
    if (typeof el.close === 'function') el.close();
    else { el.removeAttribute('open'); el.dispatchEvent(new Event('close')); }
  } else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
};

/** Starts watching the page; the returned function stops. */
export function watchOverlays(): () => void {
  let stack: Entry[] = [];
  let next = 1;
  /** Pops that are ours (we went back to take an entry away) and are not the person's. */
  let silent = 0;

  const reconcile = (): void => {
    const now = [...document.querySelectorAll(selector)].filter((el) => !shutting.has(el));
    const gone = stack.filter((e) => !now.includes(e.el) || !e.el.isConnected);
    const added = now.filter((el) => !stack.some((e) => e.el === el));
    // An overlay drawn anew in place of one that went (a page drawing again) is the same entry.
    const swap = Math.min(gone.length, added.length);
    const kept = stack.filter((e) => !gone.includes(e));
    for (let i = 0; i < swap; i++) kept.push({ el: added[i]!, id: gone[i]!.id });
    stack = kept;
    const dropped = gone.slice(swap);
    // Only while its entry is the one we are on (a page that moved on has left it behind).
    if (dropped.length > 0 && (history.state as Record<string, unknown> | null)?.[MARK] === Math.max(...dropped.map((d) => d.id))) { silent++; history.go(-dropped.length); }
    for (const el of added.slice(swap)) {
      const id = next++;
      stack.push({ el, id });
      history.pushState({ [MARK]: id }, '', location.pathname + location.search + location.hash);
    }
  };

  const onPop = (e: Event): void => {
    if (silent > 0) { silent--; e.stopImmediatePropagation(); return; }
    const state = (history.state as Record<string, unknown> | null)?.[MARK];
    const top = stack[stack.length - 1];
    // Landed on an entry no overlay is open for (one a page left behind, or a Forward): on past it.
    if (typeof state === 'number' && !stack.some((x) => x.id === state)) { e.stopImmediatePropagation(); history.back(); return; }
    if (top === undefined || state === top.id) return;   // not a pop out of an overlay
    stack.pop();
    if (top.el instanceof HTMLElement && top.el.hasAttribute('data-own-pop')) return;   // it closes itself; the page hears the pop as ever
    e.stopImmediatePropagation();
    shut(top.el);
    queueMicrotask(reconcile);
  };

  const observer = new MutationObserver(reconcile);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  addEventListener('popstate', onPop, true);
  reconcile();
  return () => { observer.disconnect(); removeEventListener('popstate', onPop, true); stack = []; };
}
