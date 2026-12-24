import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../Scripts/api.js';
import { APP_PROTOCOL, appPort, createAppPusher, shareOf, takeShareFiles, type AppPort } from '../Scripts/app.js';
import { mountSettings } from '../Scripts/pages/settings.js';
import { fakeApi, flush, ok } from './helpers.js';

/** The app's object as the page sees it: what the page posted, and a way for the "app" to answer. */
function fakePort() {
  const sent: Array<Record<string, unknown>> = [];
  const port: AppPort = { postMessage: (m: string) => { sent.push(JSON.parse(m) as Record<string, unknown>); }, onmessage: null };
  const answer = (m: unknown) => port.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  return { port, sent, answer, of: (t: string) => sent.filter((m) => m['t'] === t) };
}

const hello = (over: Record<string, unknown> = {}) => ({ t: 'hello', v: 1, app: '1.0.0', push: true, permission: 'default', ...over });

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="#3F6B57">';
  document.body.replaceChildren();
});

describe('app: finding the app', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('sees the app only when it put its object on the page', () => {
    expect(appPort(window)).toBeUndefined();
    const w = { gomApp: { postMessage: () => undefined, onmessage: null } } as unknown as Window;
    expect(appPort(w)).toBe((w as unknown as { gomApp: unknown }).gomApp);
    expect(appPort({ gomApp: 'not it' } as unknown as Window)).toBeUndefined();
  });
});

describe('app: notifications through the app', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('says hello with its protocol version, and believes what the app says of itself', () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    expect(f.of('hello')).toEqual([{ t: 'hello', v: APP_PROTOCOL, images: 0 }]);
    expect(pusher.support()).toBe('ok');
    f.answer(hello({ permission: 'denied' }));
    expect(pusher.permission()).toBe('denied');
    f.answer(hello({ push: false }));
    expect(pusher.support()).toBe('unsupported');
  });

  it('NOT-7: turning on asks the app, and the subscription is its installation id', async () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello());
    const asked = pusher.subscribe('ignored');
    expect(f.of('enable')).toHaveLength(1);
    f.answer('not json');   // a stray message is not the answer
    f.answer({ t: 'enabled', fid: 'fid-1' });
    expect(await asked).toEqual({ app: 'fid-1' });
    expect(pusher.permission()).toBe('granted');
    expect(await pusher.current()).toEqual({ app: 'fid-1' });
  });

  it('UX-4: a refusal or a failure in the app is said as the browser says it', async () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello());
    const refused = pusher.subscribe('');
    f.answer({ t: 'denied' });
    expect(await refused).toBe('denied');
    expect(pusher.permission()).toBe('denied');
    const failed = pusher.subscribe('');
    f.answer({ t: 'failed' });
    expect(await failed).toBe('failed');
    const empty = pusher.subscribe('');
    f.answer({ t: 'enabled', fid: '' });   // no id is no registration
    f.answer({ t: 'failed' });
    expect(await empty).toBe('failed');
  });

  it('NOT-9: turning off tells the app and forgets the id; opening a chat closes its notifications', async () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello({ fid: 'fid-1' }));
    await pusher.unsubscribe();
    expect(f.of('disable')).toHaveLength(1);
    expect(await pusher.current()).toBeNull();
    pusher.clear('c-1');
    expect(f.of('clear')).toEqual([{ t: 'clear', c: 'c-1' }]);
  });

  it('NOT-17: tells the app a chat was only read, so it keeps what must stay', () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello());
    pusher.clear('c-1', true);
    expect(f.of('clear')).toEqual([{ t: 'clear', c: 'c-1', read: true }]);
  });

  it('PLT-9: tells the app which conversation is looked at, and when none is', () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    pusher.viewing('c-1');
    pusher.viewing(null);
    expect(f.of('viewing')).toEqual([{ t: 'viewing', c: 'c-1' }, { t: 'viewing', c: '' }]);
  });

  it('NOT-7: hears of its registration from the hello and of each new id FCM gives it', () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    const seen = vi.fn();
    pusher.onRegistration(seen);
    f.answer(hello());
    expect(seen).not.toHaveBeenCalled();   // not registered yet
    f.answer(hello({ fid: 'fid-1' }));
    f.answer({ t: 'fid', fid: 'fid-2' });
    expect(seen.mock.calls).toEqual([[{ app: 'fid-1' }], [{ app: 'fid-2' }]]);
    const late = vi.fn();
    pusher.onRegistration(late);
    expect(late).toHaveBeenCalledWith({ app: 'fid-2' });
  });

  it('PLT-30: tells the app the colours behind the system bars, and again when they change', async () => {
    const f = fakePort();
    createAppPusher(f.port);
    expect(f.of('theme')).toEqual([{ t: 'theme', bar: '#3F6B57', page: expect.any(String) }]);
    document.querySelector('meta[name="theme-color"]')!.setAttribute('content', '#123456');
    await flush();
    expect(f.of('theme').at(-1)).toMatchObject({ bar: '#123456' });
    expect(f.of('theme')).toHaveLength(2);
  });
});

describe('app: pictures from the keyboard', () => {
  it('PLT-28: tells the app the largest picture the server takes', () => {
    const f = fakePort();
    createAppPusher(f.port, window, 5_000_000);
    expect(f.of('hello')[0]).toMatchObject({ images: 5_000_000 });
  });

  it('PLT-28: turns a GIF the keyboard gave into a file, as a paste would, and drops anything else', async () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    const got: File[] = [];
    pusher.onKeyboardImage((file) => got.push(file));
    f.answer({ t: 'image', type: 'image/gif', data: btoa('GIF89a') });
    f.answer({ t: 'image', type: 'text/html', data: btoa('<p>') });
    f.answer({ t: 'image', type: 'image/png', data: '%%% not base64' });
    f.answer({ t: 'image', type: 'image/png', data: '' });
    expect(got.map((g) => [g.name, g.type])).toEqual([['keyboard.gif', 'image/gif']]);
    expect(new TextDecoder().decode(await got[0]!.arrayBuffer())).toBe('GIF89a');
  });
});

describe('app: sharing into Gom', () => {
  const file = (n: string) => ({ url: `/app-share/${n}`, name: `${n}.jpg`, type: 'image/jpeg' });

  it('PLT-10: says it is ready and done, and hands over what the app shared, only after it was told', () => {
    const f = fakePort();
    const { shares } = createAppPusher(f.port);
    const got: Array<{ text: string; files: unknown[] }> = [];
    shares.onShare((s) => got.push(s));
    shares.ready();
    shares.done();
    expect(f.of('share-ready')).toHaveLength(1);
    expect(f.of('share-done')).toHaveLength(1);
    f.answer({ t: 'share', text: 'xem cái này', files: [file('a'), file('b')] });
    expect(got).toEqual([{ text: 'xem cái này', files: [file('a'), file('b')] }]);
  });

  it('PLT-10: takes words alone or files alone, and nothing from an empty share', () => {
    expect(shareOf('chào', [])).toEqual({ text: 'chào', files: [] });
    expect(shareOf(undefined, [file('a')])).toEqual({ text: '', files: [file('a')] });
    expect(shareOf('  ', [])).toBeNull();
    expect(shareOf(5, 'not a list')).toBeNull();
  });

  it('PLT-10: keeps only files at the app\'s own address: another address, a way out of it or no address is dropped', () => {
    const share = shareOf('', [
      file('a'), { url: 'https://evil.example/x', name: 'x', type: '' }, { url: '/api/me', name: 'y', type: '' },
      { url: '/app-share/../api/me', name: 'z', type: '' }, { name: 'no address' }, 'text', null,
    ]);
    expect(share?.files.map((x) => x.url)).toEqual(['/app-share/a']);
  });

  it('PLT-10: reads each file from the app as a file with its name and kind, and counts one that cannot be read', async () => {
    const get = vi.fn(async (url: string) => url.endsWith('/bad') ? new Response('', { status: 404 }) : url.endsWith('/gone') ? Promise.reject(new Error('net')) : new Response(url.slice(-1)));
    const taken = await takeShareFiles({ text: '', files: [file('a'), file('bad'), file('gone'), { url: '/app-share/c', name: 'c', type: '' }] }, get);
    expect(taken.failed).toBe(2);
    expect(taken.files.map((x) => [x.name, x.type.split(';')[0]])).toEqual([['a.jpg', 'image/jpeg'], ['c', 'text/plain']]);   // no kind given: the response's own
    expect(await taken.files[0]!.text()).toBe('a');
  });
});

describe('app: calls through the app', () => {
  it('CAL-10: offers calls only once the app says it makes them, and then asks the app to call', async () => {
    const f = fakePort();
    const { calls } = createAppPusher(f.port);
    expect(calls.ready()).toBe(false);
    await calls.start('c1', { name: 'Minh' });
    expect(f.of('call')).toEqual([]);   // nothing asked of an app that has not said it takes calls
    f.answer(hello());
    expect(calls.ready()).toBe(false);   // an app from before calls
    f.answer(hello({ calls: true }));
    expect(calls.ready()).toBe(true);
    await calls.start('c1', { name: 'Minh', avatar: '/api/avatars/a.webp' });
    await calls.start('c2', { name: 'Lan' });
    expect(f.of('call')).toEqual([{ t: 'call', c: 'c1', name: 'Minh', avatar: '/api/avatars/a.webp' }, { t: 'call', c: 'c2', name: 'Lan', avatar: null }]);
  });

  it('CAL-10: leaves the call to the app: frames, reloads and closing the page are none of the page\'s business', () => {
    const f = fakePort();
    const { calls } = createAppPusher(f.port);
    f.answer(hello({ calls: true }));
    calls.frame({ kind: 'ended', id: 'k', c: 'c1', outcome: 'missed' });
    calls.leaving();
    expect(calls.busy()).toBe(false);
    expect(f.sent.filter((m) => m['t'] !== 'hello' && m['t'] !== 'theme')).toEqual([]);
  });
});

describe('app: the server side of its registration', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('registers and forgets the app at its own address, with the id as the token', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApi(fetchFn as unknown as typeof fetch);
    await api.setPush({ app: 'fid-1' }, 'name');
    await api.removePush({ app: 'fid-1' });
    await api.removePush(null);
    const calls = fetchFn.mock.calls.map((c) => { const [url, init] = c as unknown as [string, RequestInit]; return [url, init.method, init.body ? JSON.parse(init.body as string) : undefined]; });
    expect(calls).toEqual([['/api/push/fcm', 'PUT', { token: 'fid-1', level: 'name', video: false, screen: false }], ['/api/push/fcm', 'DELETE', undefined], ['/api/push', 'DELETE', undefined]]);
  });

  it('CAL-11: registers what the app says its calls take: video, and showing a shared screen', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApi(fetchFn as unknown as typeof fetch);
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello({ fid: 'fid-1', calls: true, video: true, screen: true }));
    const device = await pusher.current();
    expect(device).toEqual({ app: 'fid-1', video: true, screen: true });
    await api.setPush(device!, 'name');
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ token: 'fid-1', level: 'name', video: true, screen: true });
  });

  it('CAL-12: says nothing of a screen for an app that does not show one', async () => {
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello({ fid: 'fid-1', calls: true, video: true }));
    expect(await pusher.current()).toEqual({ app: 'fid-1', video: true });
  });

  it('NOT-7: turning notifications off in Settings inside the app forgets the app, not a browser', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const f = fakePort();
    const pusher = createAppPusher(f.port);
    f.answer(hello({ fid: 'fid-1', permission: 'granted' }));
    const api = fakeApi({
      me: vi.fn(async () => ok({ gomId: 'mom', displayName: 'Mẹ', isOwner: false })), sessions: vi.fn(async () => ok([])),
      pushState: vi.fn(async () => ok({ key: '', subscribed: true, level: 'words' as const })),
    });
    history.replaceState(null, '', '/settings/notifications');
    mountSettings(root, api, vi.fn(), undefined, pusher, { path: () => '/settings/notifications', push: vi.fn(), replace: vi.fn(), onPop: vi.fn() });
    await flush();
    const toggle = root.querySelector<HTMLInputElement>('[data-push-switch]')!;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    await flush();
    expect(api.removePush).toHaveBeenCalledWith({ app: 'fid-1' });
    expect(f.of('disable')).toHaveLength(1);
  });
});

describe('the camera in the app', () => {
  it('E2E-30: only an app that says it gives the page its camera is taken to do so', () => {
    for (const [said, expected] of [[{}, false], [{ scan: true }, true]] as const) {
      const port = { postMessage: () => undefined, onmessage: null as ((e: { data: unknown }) => void) | null };
      const pusher = createAppPusher(port, window, 0);
      port.onmessage!({ data: JSON.stringify(hello(said)) });
      expect(pusher.scans()).toBe(expected);
    }
  });
});
