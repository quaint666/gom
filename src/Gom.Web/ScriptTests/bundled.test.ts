import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, text } from './helpers.js';

/** The real start of a page the Linux app carries itself (`main.ts` with `data-bundled`). */
const ME = { id: 'u1', gomId: 'lan', displayName: 'Lan', isOwner: false, readReceipts: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const q = (sel: string) => document.querySelector<HTMLElement>(sel);

let sockets: Array<{ url: string; onmessage?: (e: unknown) => void; onclose?: (e: unknown) => void; onopen?: () => void }> = [];
let requests: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
let replace: ReturnType<typeof vi.fn>;
let register: ReturnType<typeof vi.fn>;
let assigned: ReturnType<typeof vi.fn>;

async function start(page: string, address: string, me: () => Response, bundled = true) {
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url: String(url), method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string> });
    if (String(url) === '/api/me') return me();
    if (String(url) === '/api/conversations') return json([]);
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return json({}, 404);
  }));
  vi.stubGlobal('WebSocket', class {
    onmessage?: (e: unknown) => void; onclose?: (e: unknown) => void; onopen?: () => void;
    constructor(public url: string) { sockets.push(this); }
    send(): void {} close(): void {} addEventListener(): void {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
  vi.stubGlobal('requestIdleCallback', () => 0);
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register, getRegistration: async () => undefined, addEventListener: () => undefined, controller: null } });
  const at = new URL(address, 'https://gom.test');
  vi.stubGlobal('location', { pathname: at.pathname, search: at.search, hash: '', host: at.host, origin: at.origin, protocol: 'https:', href: at.href, replace, assign: assigned, reload: vi.fn() });
  document.body.innerHTML = '<main id="app"></main>';
  Object.assign(document.body.dataset, { page, source: 'https://github.com/someone/gom' });
  if (bundled) document.body.dataset['bundled'] = ''; else delete document.body.dataset['bundled'];
  await import('../Scripts/main.js');
  await flush();
}

beforeEach(() => { sockets = []; requests = []; replace = vi.fn(); assigned = vi.fn(); register = vi.fn(async () => undefined); });
afterEach(() => { vi.unstubAllGlobals(); delete (navigator as unknown as Record<string, unknown>)['serviceWorker']; delete document.body.dataset['bundled']; });

describe('a page the Linux app carries', () => {
  it('PLT-44: registers no service worker, and names no page version on requests or the socket', async () => {
    await start('home', '/', () => json(ME));
    await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0));

    expect(register).not.toHaveBeenCalled();
    expect(requests.filter((r) => 'Gom-Page-Version' in r.headers)).toEqual([]);
    expect(sockets[0]!.url).toBe('wss://gom.test/ws');
  });

  it('PLT-44: a browser\'s page still registers the worker and names its page version', async () => {
    await start('home', '/', () => json(ME), false);
    await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0));

    expect(register).toHaveBeenCalledWith('/sw.js');
    expect(sockets[0]!.url).toBe('wss://gom.test/ws?page=1');
  });

  it.each(['app_update_required', 'update_required'])('PLT-45: refused with %s, shows the update screen in place of Gom', async (error) => {
    await start('home', '/', () => json({ error }, 409));
    await vi.waitFor(() => expect(q('[data-app-update]')).not.toBeNull());

    expect(q('#app')).toBeNull();
    expect(q('[data-update]')).toBeNull();
    expect(text(q('[data-app-update]')!)).toContain('Cập nhật bằng trình cập nhật phần mềm của máy tính để dùng tiếp.');
    expect(q('a[data-app-update-get]')!.getAttribute('href')).toBe('https://someone.github.io/gom/');
  });

  it('PLT-45: signs out without being told who is signed in, asking first about unsent messages', async () => {
    localStorage.setItem('gom-outbox:lan', JSON.stringify([{ clientId: 'c1' }]));
    await start('home', '/', () => json({ error: 'app_update_required' }, 409));
    await vi.waitFor(() => expect(q('[data-app-update-signout]')).not.toBeNull());
    const signedOut = () => requests.some((r) => r.method === 'DELETE' && r.url === '/api/session');

    q('[data-app-update-signout]')!.click();
    await vi.waitFor(() => expect(q('[data-app-update-signout]')).toBeNull());
    expect(signedOut()).toBe(false);
    expect(localStorage.getItem('gom-outbox:lan')).not.toBeNull();
    q('[data-unsent-yes]')!.click();
    await vi.waitFor(() => expect(replace.mock.calls.length + assigned.mock.calls.length).toBeGreaterThan(0));
    expect(signedOut()).toBe(true);
    expect(localStorage.getItem('gom-outbox:lan')).toBeNull();
    expect(assigned).toHaveBeenCalledWith('/sign-in');
  });

  it.each([['home', '/c/abc', '/sign-in?next=%2Fc%2Fabc'], ['friends', '/friends', '/sign-in?next=%2Ffriends'], ['settings', '/settings/account', '/sign-in?next=%2Fsettings%2Faccount']])(
    'PLT-46: a visitor to %s is sent to sign in, with the way back', async (page, address, to) => {
      await start(page, address, () => json({ error: 'unauthorized' }, 401));
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(to));
      expect(sockets).toEqual([]);
    });

  it('PLT-46: someone signed in is sent on from the sign-in page', async () => {
    await start('signin', '/sign-in?next=%2Ffriends', () => json(ME));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/friends'));
  });
});
