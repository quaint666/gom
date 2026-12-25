import { listenForTaps } from '../Scripts/taps.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../Scripts/api.js';
import { mountSettings } from '../Scripts/pages/settings.js';
import { createPusher, SUBSCRIBE_WAIT_MS, type Pusher, type PushSupport } from '../Scripts/push.js';
import { fail, fakeApi, flush, ok, text } from './helpers.js';
import swSource from '../wwwroot/sw.js?raw';
import offlineSource from '../wwwroot/offline.js?raw';
import offlineHtml from '../wwwroot/offline.html?raw';
import { chosenLanguage, LANGUAGES } from '../Scripts/say.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const me = { gomId: 'mom', displayName: 'Mẹ', isOwner: false };
const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BKey', auth: 'secret' } };

function fakePusher(over: Partial<{ support: PushSupport; permission: NotificationPermission; subscribe: Pusher['subscribe']; current: Pusher['current'] }> = {}) {
  return {
    support: vi.fn(() => over.support ?? 'ok'),
    permission: vi.fn(() => over.permission ?? 'default'),
    subscribe: vi.fn(over.subscribe ?? (async () => SUB)),
    current: vi.fn(over.current ?? (async () => SUB)),
    unsubscribe: vi.fn(async () => undefined),
    clear: vi.fn(),
  };
}

describe('api: notifications', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('reads the key and the state with GET, registers with PUT and forgets with DELETE', async () => {
    const fetchFn = vi.fn(async (_u: string, init?: RequestInit) => (init?.method === 'GET' ? json({ key: 'K', subscribed: false, level: 'name' }) : new Response(null, { status: 204 })));
    const api = createApi(fetchFn as unknown as typeof fetch);
    expect(await api.pushState()).toEqual({ ok: true, data: { key: 'K', subscribed: false, level: 'name' } });
    await api.setPush(SUB, 'nothing');
    await api.removePush();
    const calls = fetchFn.mock.calls.map(([url, init]) => [url, init?.method, init?.body ? JSON.parse(init.body as string) : undefined]);
    expect(calls).toEqual([['/api/push', 'GET', undefined], ['/api/push', 'PUT', { ...SUB, level: 'nothing' }], ['/api/push', 'DELETE', undefined]]);
  });
});

describe('settings: notifications', () => {
  // The server offers words for a device not yet registered (the default for new devices).
  const state = (subscribed = false, level = 'words') => vi.fn(async () => ok({ key: 'SERVERKEY', subscribed, level }));
  const api = (extra = {}) => fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])), pushState: state(), ...extra });
  const card = () => root.querySelector('[data-push]');
  const toggle = async (on: boolean) => {
    const box = root.querySelector<HTMLInputElement>('[data-push-switch]')!;
    box.checked = on;
    box.dispatchEvent(new Event('change'));
    await flush();
  };

  it('NOT-8: shows nothing when the server has push off', async () => {
    mountSettings(root, api({ pushState: vi.fn(async () => fail('unknown', 404)) }), vi.fn(), undefined, fakePusher());
    await flush();
    expect(card()).toBeNull();
  });

  it('NOT-1: turns notifications on: asks the browser with the server key, then registers this device', async () => {
    const a = api();
    const p = fakePusher();
    mountSettings(root, a, vi.fn(), undefined, p);
    await flush();
    expect(root.querySelector<HTMLInputElement>('[data-push-switch]')!.checked).toBe(false);
    expect(root.querySelector('[data-push-level]')).toBeNull();
    expect(root.querySelector('[data-push-words-note]')).toBeNull();

    await toggle(true);
    expect(p.subscribe).toHaveBeenCalledWith('SERVERKEY');
    expect(a.setPush).toHaveBeenCalledWith(SUB, 'words');
    expect(root.querySelector<HTMLInputElement>('[data-push-switch]')!.checked).toBe(true);
    expect(text(root.querySelector('[data-push-status]')!)).toContain('Đã bật');
    expect(root.querySelector('[data-push-level]')).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('[data-push-level] input[value="words"]')!.checked).toBe(true);
    expect(text(root.querySelector('[data-push-words-note]')!)).toContain('màn hình khóa');
    expect(text(root.querySelector('[data-push-preview]')!)).toContain('ăn cơm chưa con?');   // what the lock screen will show
  });

  it('UX-4: says so and registers nothing when the person does not allow it, or the browser fails', async () => {
    for (const [answer, words] of [['denied', 'chưa cho phép'], ['failed', 'Không bật được'], ['no-service', 'không có dịch vụ thông báo đẩy']] as const) {
      const a = api();
      mountSettings(root, a, vi.fn(), undefined, fakePusher({ subscribe: async () => answer }));
      await flush();
      await toggle(true);
      expect(a.setPush).not.toHaveBeenCalled();
      expect(root.querySelector<HTMLInputElement>('[data-push-switch]')!.checked).toBe(false);
      expect(text(root.querySelector('[data-push-status]')!)).toContain(words);
    }
  });

  it('NOT-7: turns notifications off on both sides', async () => {
    const a = api({ pushState: state(true) });
    const p = fakePusher();
    mountSettings(root, a, vi.fn(), undefined, p);
    await flush();
    await toggle(false);
    expect(p.unsubscribe).toHaveBeenCalled();
    expect(a.removePush).toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>('[data-push-switch]')!.checked).toBe(false);
    expect(root.querySelector('[data-push-level]')).toBeNull();
  });

  it('NOT-2: changes how much a notification says, for this device (one registered before words were offered keeps "name")', async () => {
    const a = api({ pushState: state(true, 'name') });
    mountSettings(root, a, vi.fn(), undefined, fakePusher());
    await flush();
    expect(root.querySelector<HTMLInputElement>('[data-push-level] input[value="name"]')!.checked).toBe(true);
    root.querySelector<HTMLInputElement>('[data-push-level] input[value="nothing"]')!.dispatchEvent(new Event('change'));
    await flush();
    expect(a.setPush).toHaveBeenCalledWith(SUB, 'nothing');
    expect(root.querySelector<HTMLInputElement>('[data-push-level] input[value="nothing"]')!.checked).toBe(true);
    expect(text(root.querySelector('[data-push-preview]')!)).toContain('GomTin nhắn mới');   // the preview follows the choice
  });

  it('NOT-1: says to turn it on again when the browser no longer has the subscription', async () => {
    const a = api({ pushState: state(true) });
    mountSettings(root, a, vi.fn(), undefined, fakePusher({ current: async () => null }));
    await flush();
    root.querySelector<HTMLInputElement>('[data-push-level] input[value="nothing"]')!.dispatchEvent(new Event('change'));
    await flush();
    expect(a.setPush).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>('[data-push-switch]')!.checked).toBe(false);
    expect(text(root.querySelector('[data-push-status]')!)).toContain('bật lại');
  });

  it('NOT-15: explains the Home Screen on an iPhone, says when a browser cannot, and when the browser blocks Gom', async () => {
    for (const [p, mark] of [
      [fakePusher({ support: 'needs-home-screen' }), '[data-push-home]'],
      [fakePusher({ support: 'unsupported' }), '[data-push-unsupported]'],
      [fakePusher({ permission: 'denied' }), '[data-push-blocked]'],
    ] as const) {
      mountSettings(root, api(), vi.fn(), undefined, p);
      await flush();
      expect(root.querySelector(mark)).not.toBeNull();
      expect(root.querySelector('[data-push-switch]')).toBeNull();
    }
  });
});

describe('the device: what it can do', () => {
  const win = (ua: string, extra: Record<string, unknown> = {}, standalone = false) => ({
    navigator: { userAgent: ua, platform: 'Linux', maxTouchPoints: 0, serviceWorker: {}, ...extra },
    matchMedia: () => ({ matches: standalone }),
    PushManager: class {}, Notification: { permission: 'default' },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: number) => clearTimeout(id),
  }) as unknown as Window & typeof globalThis;

  /** A browser that asks no questions, with this push manager's subscribe. */
  const granted = (subscribe: () => Promise<unknown>) => ({
    ...win('Mozilla/5.0 (Linux; Android 15)', { serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe } }) } }),
    Notification: { permission: 'default', requestPermission: async () => 'granted' },
  }) as unknown as Window & typeof globalThis;

  it('NOT-10: gives up on a browser whose push service never answers (Helium, ungoogled-chromium) and says it has none', async () => {
    vi.useFakeTimers();
    try {
      const pending = createPusher(granted(() => new Promise(() => undefined))).subscribe('AQID');
      await vi.advanceTimersByTimeAsync(SUBSCRIBE_WAIT_MS - 1);
      let settled = false;
      void pending.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(await pending).toBe('no-service');
    } finally { vi.useRealTimers(); }
  });

  it('NOT-10: calls Brave\'s "push service error" no service too, and any other refusal a failure', async () => {
    const refused = (message: string) => createPusher(granted(async () => { throw new DOMException(message, 'AbortError'); })).subscribe('AQID');
    expect(await refused('Registration failed - push service error')).toBe('no-service');
    expect(await refused('Registration failed - permission denied')).toBe('failed');
  });

  it('NOT-15: needs the Home Screen on an iPhone or iPad until opened from there', () => {
    expect(createPusher(win('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).support()).toBe('needs-home-screen');
    expect(createPusher(win('Mozilla/5.0 (Macintosh)', { platform: 'MacIntel', maxTouchPoints: 5 })).support()).toBe('needs-home-screen');
    expect(createPusher(win('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', {}, true)).support()).toBe('ok');
  });

  it('NOT-8: subscribes with the server key, dropping an old subscription made with another key, and keeping one made with this key', async () => {
    const key = 'AQID';   // the bytes 1, 2, 3
    const made = { toJSON: () => SUB };
    const run = async (oldKey: number[] | null) => {
      const old = oldKey === null ? null : { options: { applicationServerKey: new Uint8Array(oldKey).buffer }, unsubscribe: vi.fn(async () => true) };
      const subscribe = vi.fn(async () => made);
      const w = {
        ...win('Mozilla/5.0 (Linux; Android 15)', { serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: async () => old, subscribe } }) } }),
        Notification: { permission: 'default', requestPermission: async () => 'granted' },
      } as unknown as Window & typeof globalThis;
      expect(await createPusher(w).subscribe(key)).toEqual(SUB);
      expect([...(subscribe.mock.calls[0] as unknown as [{ applicationServerKey: Uint8Array }])[0].applicationServerKey]).toEqual([1, 2, 3]);
      return old?.unsubscribe.mock.calls.length ?? 0;
    };
    expect(await run([9, 9, 9])).toBe(1);
    expect(await run([1, 2])).toBe(1);
    expect(await run([1, 2, 3])).toBe(0);
    expect(await run(null)).toBe(0);
  });

  it('NOT-15: is ok on Android, and cannot without push support', () => {
    expect(createPusher(win('Mozilla/5.0 (Linux; Android 15)')).support()).toBe('ok');
    const bare = { ...win('Mozilla/5.0 (Linux; Android 15)'), PushManager: undefined } as Record<string, unknown>;
    delete bare['PushManager'];
    expect(createPusher(bare as unknown as Window & typeof globalThis).support()).toBe('unsupported');
  });
});

/** The service worker, run in a sandbox of its own with a pretend `self`. */
function worker(windows: Array<{ url: string; focus: () => Promise<unknown>; navigate?: (u: string) => Promise<unknown>; focused?: boolean; visibilityState?: string; postMessage?: unknown }> = [], fetchFn: (r: unknown) => Promise<unknown> = async () => new Response(''), kept: string[] = []) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const openWindow = vi.fn(async () => null);
  const self = {
    location: { origin: 'https://gom.test' },
    addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); },
      // What is still on screen: the last one shown for each tag.
      getNotifications: async ({ tag }: { tag: string }) => shown.filter((s) => s.options['tag'] === tag).slice(-1)
        .map((s) => ({ title: s.title, body: s.options['body'], data: s.options['data'], close: () => { shown.splice(0, shown.length, ...shown.filter((x) => x.options['tag'] !== tag)); } })),
    },
    clients: { matchAll: async () => windows, openWindow, claim: async () => undefined },
  };
  const caches = {
    match: async (key: string | { url: string }) => (typeof key === 'string' ? `kept ${key}` : kept.includes(key.url) ? `kept ${key.url}` : undefined),
    open: async () => ({ put: async () => undefined }),
  };
  new Function('self', 'caches', 'fetch', swSource)(self, caches, fetchFn);
  const fire = async (type: string, event: Record<string, unknown>) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]!({ ...event, waitUntil: (p: Promise<unknown>) => { done = p; } });
    await done;
  };
  /** A fetch event: what the worker answers with, or undefined when it leaves the request to the browser. */
  const answer = (request: { url: string; mode: string; method?: string; headers?: Headers }) => {
    let given: Promise<unknown> | undefined;
    listeners['fetch']!({ request: { method: 'GET', headers: new Headers(), ...request }, respondWith: (p: Promise<unknown>) => { given = p; } });
    return given;
  };
  return { fire, shown, openWindow, answer, registration: self.registration };
}

describe('service worker: notifications', () => {
  const C = '3f2b8c1e-0000-4000-8000-000000000001';

  it('NOT-9: shows what the server wrote, one per conversation, opening that conversation', async () => {
    const w = worker();
    await w.fire('push', { data: { json: () => ({ c: C, title: 'Nhà mình', body: 'Minh: Đã gửi 2 ảnh' }) } });
    expect(w.shown).toEqual([{ title: 'Nhà mình', options: expect.objectContaining({ body: 'Minh: Đã gửi 2 ảnh', tag: C, renotify: true, data: { url: `/c/${C}` } }) }]);
  });

  it('ACC-25: a notice about the account adds its time, stands on its own and opens the chat list', async () => {
    const w = worker();
    await w.fire('push', { data: { json: () => ({ c: '', title: 'Gom', body: 'New sign-in: Chrome on Android', at: '2026-12-10T07:05:00Z', n: 'abc', open: '' }) } });

    const time = new Date('2026-12-10T07:05:00Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    expect(w.shown).toEqual([{ title: 'Gom', options: expect.objectContaining({ body: `New sign-in: Chrome on Android, ${time}`, tag: 'account-abc', data: { url: '/' } }) }]);
  });

  it('ACC-25: a time it cannot read is left off', async () => {
    const w = worker();
    await w.fire('push', { data: { json: () => ({ title: 'Gom', body: 'x', at: 'not a time' }) } });

    expect(w.shown[0]!.options['body']).toBe('x');
  });

  it('NOT-17: marks a taken-back message and a mention added later to stay when the chat is only read', async () => {
    const data = async (note: Record<string, unknown>) => {
      const w = worker();
      await w.fire('push', { data: { json: () => ({ c: C, m: C, title: 'Nhà', body: 'x', ...note }) } });
      return w.shown[0]!.options['data'];
    };

    expect(await data({ keep: true })).toMatchObject({ keep: true });
    expect(await data({ recalled: true })).toMatchObject({ keep: true });
    expect(await data({ keep: false, recalled: false })).not.toHaveProperty('keep');
  });

  it('NOT-9: still shows something for a push it cannot read, and never opens an address it was sent', async () => {
    const w = worker();
    await w.fire('push', { data: { json: () => { throw new SyntaxError('bad'); } } });
    await w.fire('push', { data: null });
    await w.fire('push', { data: { json: () => ({ c: '//evil.test', title: 5 }) } });
    expect(w.shown.map((s) => [s.title, s.options['body'], (s.options['data'] as { url: string }).url]))
      .toEqual([['Gom', 'Tin nhắn mới', '/'], ['Gom', 'Tin nhắn mới', '/'], ['Gom', 'Tin nhắn mới', '/']]);
  });

  it('DLV-10: tells the server the message has reached this device', async () => {
    const asked: Array<[string, RequestInit | undefined]> = [];
    const w = worker([], (async (url: unknown, init?: unknown) => { asked.push([String(url), init as RequestInit]); return new Response(null, { status: 204 }); }) as (r: unknown) => Promise<unknown>);

    await w.fire('push', { data: { json: () => ({ c: C, s: 7, title: 'Minh', body: 'chào' }) } });
    await w.fire('push', { data: { json: () => ({ c: C, s: 7, title: 'Minh', body: 'thu hồi', recalled: true }) } });
    await w.fire('push', { data: { json: () => ({ title: 'Gom', body: 'x' }) } });

    expect(asked.map(([url, init]) => [url, init?.method, init?.body])).toEqual([[`/api/conversations/${C}/delivered`, 'POST', '{"seq":7}']]);
  });

  it('NOT-9: leaves nothing on screen, and makes no sound, for the conversation you are looking at', async () => {
    const looking = { url: `https://gom.test/c/${C}`, focus: async () => null, focused: true, visibilityState: 'visible' };
    const w = worker([looking]);
    const shows = vi.spyOn(w.registration, 'showNotification');

    await w.fire('push', { data: { json: () => ({ c: C, title: 'Minh', body: 'chào' }) } });

    expect(shows).toHaveBeenCalledWith('Minh', expect.objectContaining({ silent: true, renotify: false }));
    expect(w.shown).toEqual([]);
  });

  it('NOT-9: notifies as usual when the window is behind, hidden, or on another conversation', async () => {
    const at = (url: string, focused: boolean, visibilityState: string) => ({ url, focus: async () => null, focused, visibilityState });
    for (const window of [at(`https://gom.test/c/${C}`, false, 'visible'), at(`https://gom.test/c/${C}`, true, 'hidden'), at('https://gom.test/', true, 'visible')]) {
      const w = worker([window]);
      await w.fire('push', { data: { json: () => ({ c: C, title: 'Minh', body: 'chào' }) } });
      expect(w.shown).toEqual([{ title: 'Minh', options: expect.objectContaining({ renotify: true }) }]);
    }
  });

  it('NOT-9: a tap brings an open Gom window forward on the conversation, or opens one', async () => {
    const navigate = vi.fn(async (u: string) => ({ url: u }));
    const win = { url: 'https://gom.test/', focus: vi.fn(async () => win), navigate };
    const open = worker([win]);
    const close = vi.fn();
    await open.fire('notificationclick', { notification: { close, data: { url: `/c/${C}` } } });
    expect(close).toHaveBeenCalled();
    expect(win.focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(`https://gom.test/c/${C}`);
    expect(open.openWindow).not.toHaveBeenCalled();

    const none = worker([]);
    await none.fire('notificationclick', { notification: { close: vi.fn(), data: { url: `/c/${C}` } } });
    expect(none.openWindow).toHaveBeenCalledWith(`https://gom.test/c/${C}`);
  });
});

describe('service worker: a tap with Gom open', () => {
  const C = '3f2b8c1e-0000-4000-8000-000000000001';
  const tap = (w: ReturnType<typeof worker>) => w.fire('notificationclick', { notification: { close: vi.fn(), data: { url: `/c/${C}` } } });

  function open(answer: boolean) {
    const navigate = vi.fn(async (u: string) => ({ url: u }));
    const postMessage = vi.fn((_data: unknown, ports: MessagePort[]) => { ports[0]!.postMessage(answer); });
    const win = { url: 'https://gom.test/', focus: vi.fn(async () => win), navigate, postMessage };
    return { navigate, postMessage, w: worker([win]) };
  }

  it('NOT-9: asks the open window to show the conversation, without loading it again', async () => {
    const t = open(true);
    await tap(t.w);
    expect(t.postMessage.mock.calls[0]![0]).toEqual({ open: `/c/${C}` });
    expect(t.navigate).not.toHaveBeenCalled();
  });

  it('NOT-9: loads the conversation in a window that cannot show it', async () => {
    const t = open(false);
    await tap(t.w);
    expect(t.navigate).toHaveBeenCalledWith(`https://gom.test/c/${C}`);
  });
});

describe('page: a notification was tapped', () => {
  const C = '3f2b8c1e-0000-4000-8000-000000000001';

  function page(shows: boolean) {
    let listener: (event: MessageEvent) => void = () => undefined;
    const show = vi.fn(() => shows);
    listenForTaps({ addEventListener: (_type: string, fn: unknown) => { listener = fn as typeof listener; }, startMessages: () => undefined } as unknown as ServiceWorkerContainer, show);
    const answer = vi.fn();
    const send = (data: unknown) => listener({ data, ports: [{ postMessage: answer }] } as unknown as MessageEvent);
    return { show, answer, send };
  }

  it('NOT-9: shows the place and says so', () => {
    const p = page(true);
    p.send({ open: `/c/${C}` });
    expect(p.show).toHaveBeenCalledWith(`/c/${C}`);
    expect(p.answer).toHaveBeenCalledWith(true);
  });

  it('NOT-9: says when it cannot, and takes no other address', () => {
    const p = page(false);
    p.send({ open: '/friends' });
    expect(p.answer).toHaveBeenCalledWith(false);
    p.send({ open: 'https://elsewhere.test/' });
    p.send({ open: '/c/not-an-id' });
    expect(p.show).toHaveBeenCalledTimes(1);
  });
});

describe('service worker: no connection', () => {
  const PAGE = { url: 'https://gom.test/c/abc', mode: 'navigate' };

  it('PLT-4: gives the page when it comes in, and the "no connection" page when the network fails', async () => {
    const page = new Response('the page');
    expect(await worker([], async () => page).answer(PAGE)).toBe(page);
    expect(await worker([], async () => { throw new TypeError('offline'); }).answer(PAGE)).toBe('kept /offline.html');
  });

  it('PLT-4: gives the "no connection" page for what Cloudflare and the server say when Gom is away (502, 503, 504, 530), and the page for any other answer', async () => {
    for (const status of [502, 503, 504, 530]) {
      expect(await worker([], async () => new Response('Cloudflare', { status })).answer(PAGE)).toBe('kept /offline.html');
    }
    for (const status of [200, 302, 401, 404, 500]) {
      const page = new Response('the page', { status });
      expect(await worker([], async () => page).answer(PAGE)).toBe(page);
    }
  });

  it('PLT-4: asks once more, quickly, for a page that fails or is answered "away" the first time, and shows the "no connection" page only when the second try fails too', async () => {
    const page = new Response('the page');
    let calls = 0;
    expect(await worker([], async () => { calls++; if (calls === 1) throw new TypeError('reset'); return page; }).answer(PAGE)).toBe(page);
    expect(calls).toBe(2);
    calls = 0;
    expect(await worker([], async () => { calls++; return calls === 1 ? new Response('Cloudflare', { status: 530 }) : page; }).answer(PAGE)).toBe(page);
    expect(calls).toBe(2);
    calls = 0;
    expect(await worker([], async () => { calls++; throw new TypeError('offline'); }).answer(PAGE)).toBe('kept /offline.html');
    expect(calls).toBe(2);   // twice, not more
    calls = 0;
    expect(await worker([], async () => { calls++; return new Response('Cloudflare', { status: 502 }); }).answer(PAGE)).toBe('kept /offline.html');
    expect(calls).toBe(2);
  });

  it('PLT-4: leaves a prefetch to the browser: Cloudflare refuses one with a 503, and that answer must not become the "no connection" page', async () => {
    let calls = 0;
    const w = worker([], async () => { calls++; return new Response('', { status: 503 }); });
    const request = (headers: Record<string, string>) => ({ ...PAGE, headers: new Headers(headers) });
    expect(w.answer(request({ 'Sec-Purpose': 'prefetch' }))).toBeUndefined();
    expect(w.answer(request({ 'Sec-Purpose': 'prefetch;anonymous-client-ip' }))).toBeUndefined();
    expect(w.answer(request({ Purpose: 'prefetch' }))).toBeUndefined();
    expect(calls).toBe(0);   // not fetched by the worker at all
    // a page opened by the person, with the same answer, is still the "no connection" page
    expect(await w.answer(request({}))).toBe('kept /offline.html');
  });

  it('PLT-4: does not ask again for a page that hung: it had its 8 seconds', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      let settled: unknown = 'waiting';
      void worker([], () => { calls++; return new Promise(() => undefined); }).answer(PAGE)!.then((r) => { settled = r; });
      await vi.advanceTimersByTimeAsync(9000);
      expect(settled).toBe('kept /offline.html');
      expect(calls).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('PLT-5: tells the "no connection" page why it was given, when asked', async () => {
    const w = worker([], async () => new Response('Cloudflare', { status: 530 }));
    await w.answer(PAGE);
    const said: unknown[] = [];
    await w.fire('message', { data: 'why', source: { postMessage: (m: unknown) => said.push(m) } });
    expect(said).toEqual([{ why: 'the server answered 530' }]);
    const failing = worker([], async () => { throw new TypeError('offline'); });
    await failing.answer(PAGE);
    const again: unknown[] = [];
    await failing.fire('message', { data: 'why', source: { postMessage: (m: unknown) => again.push(m) } });
    expect(again).toEqual([{ why: 'the request failed (TypeError)' }]);
  });

  it('PLT-4: stops waiting for a page that hangs, and gives the "no connection" page after 8 seconds', async () => {
    vi.useFakeTimers();
    try {
      let settled: unknown = 'waiting';
      void worker([], () => new Promise(() => undefined)).answer(PAGE)!.then((r) => { settled = r; });
      await vi.advanceTimersByTimeAsync(7900);
      expect(settled).toBe('waiting');
      await vi.advanceTimersByTimeAsync(200);
      expect(settled).toBe('kept /offline.html');
    } finally { vi.useRealTimers(); }
  });

  it('PLT-4: gives a stored copy of a file after 3 seconds of a hanging network, and keeps waiting for a file it has no copy of', async () => {
    vi.useFakeTimers();
    try {
      const CSS = 'https://gom.test/css/gom.css';
      const w = worker([], () => new Promise(() => undefined), [CSS]);
      const got: Record<string, unknown> = { kept: 'waiting', new: 'waiting' };
      void w.answer({ url: CSS, mode: 'no-cors' })!.then((r) => { got['kept'] = r; });
      void w.answer({ url: 'https://gom.test/js/main.abc123.js', mode: 'no-cors' })!.then((r) => { got['new'] = r; });
      await vi.advanceTimersByTimeAsync(2900);
      expect(got).toEqual({ kept: 'waiting', new: 'waiting' });
      await vi.advanceTimersByTimeAsync(200);
      expect(got).toEqual({ kept: `kept ${CSS}`, new: 'waiting' });
      await vi.advanceTimersByTimeAsync(60000);
      expect(got['new']).toBe('waiting');
    } finally { vi.useRealTimers(); }
  });

  it('PLT-4: gives the network\'s file when it comes in, and a stored copy when the network fails', async () => {
    const CSS = 'https://gom.test/css/gom.css';
    const fresh = new Response('fresh');
    expect(await worker([], async () => fresh, [CSS]).answer({ url: CSS, mode: 'no-cors' })).toBe(fresh);
    expect(await worker([], async () => { throw new TypeError('offline'); }, [CSS]).answer({ url: CSS, mode: 'no-cors' })).toBe(`kept ${CSS}`);
  });

  it('PLT-4: gives a stored copy of a file, not the error page, when the server says it is away (the "no connection" page needs its styles and script)', async () => {
    const CSS = 'https://gom.test/css/gom.css';
    for (const status of [502, 503, 504, 530]) {
      expect(await worker([], async () => new Response('Cloudflare', { status }), [CSS]).answer({ url: CSS, mode: 'no-cors' })).toBe(`kept ${CSS}`);
    }
    const fine = new Response('fresh', { status: 200 });
    expect(await worker([], async () => fine, [CSS]).answer({ url: CSS, mode: 'no-cors' })).toBe(fine);
  });
});

describe('the "no connection" page', () => {
  type Run = { onLine?: boolean; browser?: string; stored?: string | null; fetchFn?: (url: string, init: unknown) => Promise<{ status: number; body?: { cancel(): Promise<void> } }> };
  function run(opts: Run = {}) {
    document.body.innerHTML = `<div data-case="network" hidden></div><div data-case="server"></div><a href="/" data-retry data-k="retry">Try again</a><p data-status></p><button data-language data-k="other">Tiếng Việt</button>`;
    return start(opts);
  }
  function start(opts: Run) {
    const listeners: Record<string, () => void> = {};
    const location = { reload: vi.fn(), href: 'https://gom.test/c/abc' };
    const fetchFn = vi.fn(opts.fetchFn ?? (async () => { throw new TypeError('offline'); }));
    const store: Record<string, string> = opts.stored == null ? {} : { 'gom-language': opts.stored };
    const localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
    new Function('document', 'location', 'addEventListener', 'navigator', 'fetch', 'localStorage', offlineSource)(
      document, location, (type: string, fn: () => void) => { listeners[type] = fn; }, { onLine: opts.onLine ?? true, language: opts.browser ?? 'en-US' }, fetchFn, localStorage);
    return { location, listeners, fetchFn, store };
  }
  const status = () => document.querySelector('[data-status]')!.textContent;
  const shown = () => [...document.querySelectorAll('[data-case]')].filter((e) => !(e as HTMLElement).hidden).map((e) => (e as HTMLElement).dataset['case']);

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('PLT-5: tries the same address again, not the home page, when "Try again" is tapped', () => {
    const { location } = run();
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('[data-retry]')!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('PLT-5: tries again by itself when the device is back online', () => {
    const { location, listeners } = run();
    listeners['online']!();
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('PLT-5: says "no network" when the device is offline, and "Gom is resting" when the network is there', () => {
    run({ onLine: false });
    expect(shown()).toEqual(['network']);
    run({ onLine: true });
    expect(shown()).toEqual(['server']);
  });

  it('PLT-5: counts down to a try, and tries after 1, 5, 15 and then every 60 seconds, without reloading while the server stays away', async () => {
    const { location, fetchFn } = run();
    expect(status()).toBe('Trying again in 1 s');
    for (const wait of [1, 5, 15, 60, 60]) {
      const before = fetchFn.mock.calls.length;
      await vi.advanceTimersByTimeAsync((wait - 1) * 1000 + 500);
      expect(fetchFn.mock.calls.length).toBe(before);   // still waiting
      await vi.advanceTimersByTimeAsync(600);
      expect(fetchFn.mock.calls.length).toBe(before + 1);
    }
    expect(location.reload).not.toHaveBeenCalled();
  });

  it('PLT-5: keeps waiting when the server answers that it is away (502, 503, 504, 530), and reloads on any other answer', async () => {
    for (const away of [502, 503, 504, 530]) {
      const { location } = run({ fetchFn: async () => ({ status: away }) });
      await vi.advanceTimersByTimeAsync(1600);
      expect(location.reload).not.toHaveBeenCalled();
    }
    for (const fine of [200, 302, 401, 404]) {
      const { location, fetchFn } = run({ fetchFn: async () => ({ status: fine }) });
      await vi.advanceTimersByTimeAsync(1600);
      expect(location.reload).toHaveBeenCalledOnce();
      expect(fetchFn).toHaveBeenCalledWith('https://gom.test/c/abc', { cache: 'no-store' });
    }
  });

  it('PLT-5: picks its language as the pages do: the remembered choice, else English for an English browser and Vietnamese for any other', () => {
    for (const [stored, browser] of [[null, 'en-US'], [null, 'en'], [null, 'vi-VN'], [null, 'fr-FR'], ['vi', 'en-US'], ['en', 'vi-VN'], ['xx', 'en-US'], ['xx', 'vi']] as const) {
      run({ stored, browser });
      expect(document.documentElement.lang, `${stored} ${browser}`).toBe(chosenLanguage(() => stored, browser));
    }
  });

  it('PLT-5: has words for every language the pages offer, so a new language cannot be added without them', () => {
    for (const [code] of LANGUAGES) {
      run({ stored: code, browser: 'fr-FR' });
      expect(document.documentElement.lang, code).toBe(code);
    }
  });

  it('PLT-5: says its words in Vietnamese for a Vietnamese choice, in the status line, the button and the title too', () => {
    run({ stored: 'vi' });
    expect(status()).toBe('Tự thử lại sau 1 giây');
    expect(document.querySelector('[data-retry]')!.textContent).toBe('Thử lại');
    expect(document.querySelector('[data-language]')!.textContent).toBe('English');
    expect(document.title).toBe('Gom: mất kết nối');
  });

  it('PLT-5: has a button for the other language that changes the page at once, keeps counting, and is remembered for the pages (the same key)', () => {
    const { store } = run({ browser: 'en-US' });
    expect(document.querySelector('[data-language]')!.textContent).toBe('Tiếng Việt');
    (document.querySelector('[data-language]') as HTMLElement).click();
    expect(store['gom-language']).toBe('vi');
    expect(document.documentElement.lang).toBe('vi');
    expect(document.querySelector('[data-retry]')!.textContent).toBe('Thử lại');

    expect(status()).toMatch(/^Tự thử lại sau \d+ giây$/);
    (document.querySelector('[data-language]') as HTMLElement).click();
    expect(store['gom-language']).toBe('en');
    expect(status()).toMatch(/^Trying again in \d+ s$/);
  });

  it('PLT-5: is English in offline.html itself (a browser without the script), the same words as the script\'s English', () => {
    const page = new DOMParser().parseFromString(offlineHtml, 'text/html');
    for (const script of page.querySelectorAll('script')) script.remove();   // the script is run by the test itself
    document.body.replaceChildren(...page.body.childNodes);
    const before = [...document.querySelectorAll('[data-k]')].map((e) => e.textContent);
    expect(before.length).toBeGreaterThan(4);
    expect(page.documentElement.lang).toBe('en');
    start({ browser: 'en-US' });
    expect([...document.querySelectorAll('[data-k]')].map((e) => e.textContent)).toEqual(before);
    expect(document.title).toBe('Gom: no connection');
  });
});

describe('service worker: a message taken back', () => {
  const C = '3f2b8c1e-0000-4000-8000-000000000001';
  const M1 = '9a000000-0000-4000-8000-000000000001';
  const M2 = '9a000000-0000-4000-8000-000000000002';
  const words = (m: string, body: string) => ({ data: { json: () => ({ c: C, m, title: 'Minh', body }) } });
  const recalled = (m: string) => ({ data: { json: () => ({ c: C, m, title: 'Minh', body: 'Tin nhắn đã được thu hồi', recalled: true }) } });

  it('NOT-5: keeps the message id with its notification', async () => {
    const w = worker();
    await w.fire('push', words(M1, 'mật khẩu wifi là 1234'));
    expect(w.shown[0]!.options['data']).toEqual({ url: `/c/${C}`, m: M1 });
  });

  it('NOT-5: replaces the words of its notification, quietly', async () => {
    const w = worker();
    await w.fire('push', words(M1, 'mật khẩu wifi là 1234'));
    await w.fire('push', recalled(M1));
    expect(w.shown[1]).toEqual({ title: 'Minh', options: expect.objectContaining({ body: 'Tin nhắn đã được thu hồi', tag: C, renotify: false, silent: true }) });
  });

  it('NOT-5: leaves a newer message\'s notification as it is, shown again without a sound', async () => {
    const w = worker();
    await w.fire('push', words(M1, 'cũ'));
    await w.fire('push', words(M2, 'mới hơn'));
    await w.fire('push', recalled(M1));
    expect(w.shown[2]).toEqual({ title: 'Minh', options: expect.objectContaining({ body: 'mới hơn', tag: C, silent: true, renotify: false, data: { url: `/c/${C}`, m: M2 } }) });
  });

  it('NOT-5: with nothing shown for the conversation, still shows something, quietly', async () => {
    const w = worker();
    await w.fire('push', recalled(M1));
    expect(w.shown).toEqual([{ title: 'Minh', options: expect.objectContaining({ body: 'Tin nhắn đã được thu hồi', silent: true, renotify: false }) }]);
  });
});
