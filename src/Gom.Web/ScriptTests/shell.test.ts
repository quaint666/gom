import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changesAtOnce, createShell, viewOf, type Shell, type View } from '../Scripts/shell.js';

let root: HTMLElement;
let shell: Shell;
const mounted: View[] = [];
const popped = vi.fn();

const tab = (view: string) => { const a = document.createElement('a'); a.className = 'tab-i'; a.dataset['tab'] = view; a.href = view === 'chats' ? '/' : `/${view === 'contacts' ? 'friends' : view}`; document.body.append(a); return a; };
const click = (el: Element, init: MouseEventInit = {}) => { const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }); el.dispatchEvent(e); return e; };
const visible = () => [...root.querySelectorAll<HTMLElement>('.view')].filter((v) => !v.hidden).map((v) => v.dataset['view']);

beforeEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, '', '/friends');
  root = document.createElement('main');
  document.body.append(root);
  mounted.length = 0;
  popped.mockClear();
  addEventListener('popstate', popped);
  shell = createShell({
    root, start: viewOf(location.pathname), title: (page) => `title ${page}`, still: () => true, idle: () => undefined,
    mount: { chats: (el) => { mounted.push('chats'); el.textContent = 'chats'; }, contacts: (el) => { mounted.push('contacts'); el.textContent = 'contacts'; }, settings: (el) => { mounted.push('settings'); el.textContent = 'settings'; } },
  });
});
afterEach(() => { shell.stop(); removeEventListener('popstate', popped); });

describe('shell: Chats, Contacts and Settings are one page', () => {
  it('PLT-3: knows the place an address belongs to', () => {
    expect([['/', 'chats'], ['/c/abc', 'chats'], ['/friends', 'contacts'], ['/settings', 'settings'], ['/settings/privacy', 'settings'], ['/settingsx', 'chats']].map(([p]) => viewOf(p!)))
      .toEqual(['chats', 'chats', 'contacts', 'settings', 'settings', 'chats']);
  });

  it('PLT-3: shows the place of the address and has Chats ready too (its socket carries calls), the third only when first wanted', () => {
    expect(visible()).toEqual(['contacts']);
    expect(mounted.sort()).toEqual(['chats', 'contacts']);
    expect(root.querySelector('[data-view="settings"]')!.textContent).toBe('');
  });

  it('PLT-3: builds the places not shown yet once the page is idle, so the first tap shows a finished screen; each only once', () => {
    shell.stop();
    document.body.replaceChildren(); root = document.createElement('main'); document.body.append(root);
    mounted.length = 0;
    const jobs: (() => void)[] = [];
    shell = createShell({
      root, start: 'contacts', title: () => '', still: () => true, idle: (job) => { jobs.push(job); },
      mount: { chats: () => { mounted.push('chats'); }, contacts: () => { mounted.push('contacts'); }, settings: () => { mounted.push('settings'); } },
    });
    expect(mounted.sort()).toEqual(['chats', 'contacts']);   // nothing waits for the idle moment that is needed now
    expect(jobs.length).toBeGreaterThan(0);
    jobs.forEach((j) => j());
    expect(mounted.sort()).toEqual(['chats', 'contacts', 'settings']);
    expect(visible()).toEqual(['contacts']);   // built hidden, shown as before
    click(tab('settings'));
    expect(mounted.filter((v) => v === 'settings')).toHaveLength(1);
  });

  it('PLT-3: a tab changes the place with no page load: the address moves, the title and body follow, nothing is mounted twice', () => {
    const settings = tab('settings');
    const e = click(settings);
    expect(e.defaultPrevented).toBe(true);
    expect(visible()).toEqual(['settings']);
    expect(location.pathname).toBe('/settings');
    expect(document.body.dataset['page']).toBe('settings');
    expect(document.title).toBe('title settings');
    expect(mounted.filter((v) => v === 'settings')).toHaveLength(1);
    click(tab('contacts')); click(tab('settings'));
    expect(mounted.filter((v) => v === 'settings')).toHaveLength(1);   // kept, as it was
    expect(root.querySelector('[data-view="settings"]')!.textContent).toBe('settings');
  });

  it('PLT-3: tells every page the address moved (an open chat closes, a Settings part returns to the menu)', () => {
    click(tab('chats'));
    expect(popped).toHaveBeenCalled();
    expect(location.pathname).toBe('/');
  });

  it('PLT-3: leaves a modified click, another button and the tab already shown to the browser', () => {
    expect(click(tab('settings'), { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(click(tab('settings'), { button: 1 }).defaultPrevented).toBe(false);
    expect(visible()).toEqual(['contacts']);
    expect(location.pathname).toBe('/friends');
  });

  it('PLT-3: does nothing when the tab already shown is tapped: no page load, no new history step', () => {
    const before = history.length;
    const e = click(tab('contacts'));
    expect(e.defaultPrevented).toBe(true);
    expect(visible()).toEqual(['contacts']);
    expect(location.pathname).toBe('/friends');
    expect(history.length).toBe(before);
    expect(popped).not.toHaveBeenCalled();
  });

  it('PLT-3: follows the Back button, with the places as they were', () => {
    click(tab('settings'));
    history.replaceState(null, '', '/friends');   // what Back does to the address
    dispatchEvent(new PopStateEvent('popstate'));
    expect(visible()).toEqual(['contacts']);
    expect(mounted.filter((v) => v === 'contacts')).toHaveLength(1);
  });

  it('PLT-3: opens a chat\'s address inside the page, on Chats; anything else is a page to load', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(shell.open(`/c/${id}`)).toBe(true);
    expect(visible()).toEqual(['chats']);
    expect(location.pathname).toBe(`/c/${id}`);
    expect(shell.open('/friends')).toBe(true);
    expect(visible()).toEqual(['contacts']);
    expect(shell.open(`/c/${id}?call=1`)).toBe(false);
    expect(shell.open('/sign-in')).toBe(false);
    expect(shell.open('/help')).toBe(false);
  });

  it('UX-5: slides by a view transition where the browser has one, naming the direction, and changes at once where it has none', async () => {
    const doc = document as unknown as { startViewTransition?: (cb: () => void) => { finished: Promise<void>; ready: Promise<void>; updateCallbackDone: Promise<void> } };
    const seen: Array<string | undefined> = [];
    doc.startViewTransition = (cb) => { seen.push(document.documentElement.dataset['shift'], document.documentElement.dataset['dir']); cb(); return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve() }; };
    try {
      const still = createShell({ root: document.createElement('main'), start: 'contacts', title: () => '', still: () => false, mount: { chats: () => undefined, contacts: () => undefined, settings: () => undefined } });
      expect(still.open('/settings')).toBe(true);
      expect(seen).toEqual(['tabs', 'fwd']);
      expect(still.open('/')).toBe(true);
      expect(seen.slice(2)).toEqual(['tabs', 'back']);
      still.stop();
      await Promise.resolve(); await Promise.resolve();
      expect(document.documentElement.dataset['shift']).toBeUndefined();   // the names come off when it is over
    } finally { delete doc.startViewTransition; }
  });
});

describe('shell: how a change of place looks', () => {
  /** A tap on a tab of a screen this wide, and whether the browser was asked to fade between the two places. */
  const faded = (phone: boolean): boolean => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: phone && q.includes('max-width: 899.98px'), media: q } as MediaQueryList));
    const fade = vi.fn((change: () => void) => { change(); return { ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), finished: Promise.resolve() }; });
    (document as unknown as { startViewTransition?: unknown }).startViewTransition = fade;
    shell.stop();
    document.body.replaceChildren(); root = document.createElement('main'); document.body.append(root);
    shell = createShell({ root, start: 'chats', title: () => '', still: changesAtOnce, idle: () => undefined, mount: { chats: () => undefined, contacts: () => undefined, settings: () => undefined } });
    click(tab('settings'));
    expect(visible()).toEqual(['settings']);
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
    vi.restoreAllMocks();
    return fade.mock.calls.length > 0;
  };

  it('UX-23: on a phone another place is there at once, on a computer it fades in', () => {
    expect(faded(true)).toBe(false);
    expect(faded(false)).toBe(true);
  });
});
