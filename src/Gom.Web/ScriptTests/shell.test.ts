import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShell, viewOf, type Shell, type View } from '../Scripts/shell.js';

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
    root, start: viewOf(location.pathname), title: (page) => `title ${page}`, idle: () => undefined,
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
      root, start: 'contacts', title: () => '', idle: (job) => { jobs.push(job); },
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

  it('CON-13: opens Contacts inside the page for one who came from the chat list to add a friend, the address saying so', () => {
    expect(shell.open('/friends?add')).toBe(true);
    expect(visible()).toEqual(['contacts']);
    expect(location.search).toBe('?add');
  });
});

describe('shell: how a change of place looks', () => {
  it('UX-23: another place is there at once, with no fade asked of the browser', () => {
    const fade = vi.fn();
    const doc = document as unknown as { startViewTransition?: unknown };
    doc.startViewTransition = fade;
    try {
      click(tab('settings'));
      expect(visible()).toEqual(['settings']);
      expect(fade).not.toHaveBeenCalled();
    } finally { delete doc.startViewTransition; }
  });
});
