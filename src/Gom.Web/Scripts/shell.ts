/**
 * Chats, Contacts and Settings are one page: the three screens live side by side in the document and the tab bar only shows one of
 * them, so changing place never loads a page again (the sockets, a half-written message and the lists stay as they were). Each place
 * is mounted when first shown (Chats always, for the socket that carries calls). The address changes as it always did (/, /friends,
 * /settings), so a reload, a link and the Back button all still work, and every page's own idea of the address is told by a
 * `popstate`. Where the browser can, the left column slides and the right one fades (a view transition); where it cannot, or less
 * motion is asked for, the screen simply changes.
 */
export type View = 'chats' | 'contacts' | 'settings';

const ORDER: readonly View[] = ['chats', 'contacts', 'settings'];
const PATHS: Record<View, string> = { chats: '/', contacts: '/friends', settings: '/settings' };
/** What `body[data-page]` says for each (the stylesheet and the title follow it). */
export const PAGE_OF: Record<View, string> = { chats: 'home', contacts: 'friends', settings: 'settings' };

/** The place an address belongs to: anything not Contacts or Settings is a chat. */
export const viewOf = (path: string): View => path === '/friends' ? 'contacts' : path === '/settings' || path.startsWith('/settings/') ? 'settings' : 'chats';

/** Sent to a place's element when it is shown again: it stayed as it was while away, so it asks for what is new. */
export const SHOWN = 'gom-shown';

const CHAT_PATH = /^\/c\/[0-9a-f-]{36}$/i;

export interface ShellOptions {
  /** The element the screens go in. */
  root: HTMLElement;
  /** Draws a place into its own element (called once, when it is first shown; Chats at the start). */
  mount: Record<View, (el: HTMLElement) => void>;
  /** The place to show now, from the address. */
  start: View;
  /** The tab's title for the window. */
  title(page: string): string;
  /** Less motion is asked for. */
  still(): boolean;
  /** Runs a job when the page has nothing else to do (the places not shown yet are built then); tests pass their own. */
  idle?: (job: () => void) => void;
}

export interface Shell {
  current(): View;
  /** Opens an address inside the page if it is one of the three places, a part of Settings or a chat; false: the caller loads it as a page. */
  open(path: string): boolean;
  /** Takes its listeners off (for tests; the page keeps its shell as long as it lives). */
  stop(): void;
}

type Transitioning = Document & { startViewTransition?: (update: () => void) => { finished: Promise<unknown>; ready: Promise<unknown>; updateCallbackDone: Promise<unknown> } };

/** A phone (the Android app is one) changes place at once; a computer fades, unless the device asks for less motion. */
export const changesAtOnce = (): boolean => matchMedia('(prefers-reduced-motion: reduce), (max-width: 899.98px)').matches;

export function createShell(o: ShellOptions): Shell {
  const els = {} as Record<View, HTMLElement>;
  const mounted = new Set<View>();
  let now: View = o.start;
  for (const v of ORDER) {
    const el = document.createElement('div');
    el.className = 'view';
    el.dataset['view'] = v;
    el.hidden = v !== now;
    els[v] = el;
    o.root.append(el);
  }
  const ensure = (v: View): void => { if (!mounted.has(v)) { mounted.add(v); o.mount[v](els[v]); } };
  ensure('chats');
  ensure(now);
  /** The other places are built hidden once the page is quiet, so the first tap shows a finished screen instead of loading. */
  const idle = o.idle ?? ((job: () => void) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(job, { timeout: 4000 }); else setTimeout(job, 1500); });
  let gone = false;
  for (const v of ORDER) idle(() => { if (!gone) ensure(v); });

  const swap = (next: View): void => {
    const again = mounted.has(next);
    ensure(next);
    for (const v of ORDER) els[v].hidden = v !== next;
    now = next;
    document.body.dataset['page'] = PAGE_OF[next];
    document.title = o.title(PAGE_OF[next]);
    if (again) els[next].dispatchEvent(new Event(SHOWN));
  };

  function show(next: View): void {
    if (next === now) return;
    const doc = document as Transitioning;
    if (o.still() || typeof doc.startViewTransition !== 'function') { swap(next); return; }
    const root = document.documentElement;
    root.dataset['shift'] = 'tabs';
    root.dataset['dir'] = ORDER.indexOf(next) < ORDER.indexOf(now) ? 'back' : 'fwd';
    const run = doc.startViewTransition(() => swap(next));
    const done = (): void => { delete root.dataset['shift']; delete root.dataset['dir']; };
    // A second change while one is running skips the first: that is not an error, the place has changed all the same.
    for (const p of [run.ready, run.updateCallbackDone]) p?.catch(() => undefined);
    void run.finished.then(done, done);
  }

  /** Every page keeps its own idea of the address (an open chat, a Settings part): after the address moves, each is told. */
  const told = (): void => { dispatchEvent(new PopStateEvent('popstate')); };

  function go(next: View, path: string = PATHS[next]): void {
    if (location.pathname + location.search !== path) history.pushState(null, '', path);
    show(next);
    told();
  }

  const onPop = (): void => show(viewOf(location.pathname));
  let sameTab = false;
  /** A tap on the tab already shown does nothing: it is not a link to follow (that reloaded the page and made the tab inflate). Runs after the page's own handlers. */
  const onSame = (e: MouseEvent): void => { if (sameTab) { sameTab = false; if (!e.defaultPrevented) e.preventDefault(); } };
  const onClick = (e: MouseEvent): void => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const tab = (e.target as Element | null)?.closest<HTMLElement>('a.tab-i[data-tab]');
    const next = tab === null || tab === undefined ? undefined : ORDER.find((v) => v === tab.dataset['tab']);
    if (next === undefined) return;
    if (next === now) { sameTab = true; return; }   // the page's own handler may act (Chats closes a chat); the browser must not load the page again
    e.preventDefault();
    e.stopImmediatePropagation();
    go(next);
  };
  addEventListener('popstate', onPop);
  document.addEventListener('click', onClick, true);
  document.addEventListener('click', onSame);

  return {
    current: () => now,
    stop() { gone = true; removeEventListener('popstate', onPop); document.removeEventListener('click', onClick, true); document.removeEventListener('click', onSame); },
    open(path) {
      const place = (Object.keys(PATHS) as View[]).find((v) => PATHS[v] === path);
      if (place !== undefined) { go(place); return true; }
      if (CHAT_PATH.test(path)) { go('chats', path); return true; }
      if (path.startsWith('/settings/')) { go('settings', path); return true; }
      return false;
    },
  };
}
