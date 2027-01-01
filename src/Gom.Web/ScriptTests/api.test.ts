import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi, REQUEST_TIMEOUT_MS, UPLOAD_STALL_MS } from '../Scripts/api.js';
import { errorText } from '../Scripts/text.js';
import textSource from '../Scripts/text.ts?raw';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('api', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('signs in with a JSON POST to /api/session, same-origin, and returns the user', async () => {
    const fetchFn = vi.fn(async () => json({ gomId: 'me', displayName: 'Me', isOwner: false }));
    const result = await createApi(fetchFn).signIn('me', 'secret password');

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/session');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ gomId: 'me', password: 'secret password' });
    expect(result).toEqual({ ok: true, data: { gomId: 'me', displayName: 'Me', isOwner: false } });
  });

  it('E2E-38: without the code of encrypted chats, a message with sealed files is sent nowhere', async () => {
    const fetchFn = vi.fn(async () => json({}));
    const sealed = { id: 'f', k: 'k', sha: 's', n: 1, kind: 'file' as const, name: 'a' };
    expect(await createApi(fetchFn).sendFiles('c', 'k1', 'chữ', [sealed])).toMatchObject({ ok: false, error: 'chat_encrypted' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('PLT-6: says which page code it runs with every request, and tells the page when the server wants a newer one', async () => {
    const fetchFn = vi.fn(async () => json({ error: 'update_required' }, 409));
    const onTooOld = vi.fn();
    const api = createApi(fetchFn, undefined, { onTooOld });
    await api.me();
    await api.signIn('a', 'b');
    for (const call of fetchFn.mock.calls as unknown as [string, RequestInit][]) expect(new Headers(call[1].headers).get('Gom-Page-Version')).toBe('1');
    expect(onTooOld).toHaveBeenCalledTimes(2);
    expect(errorText({ ok: false, status: 409, error: 'update_required' })).toBe('Gom vừa được cập nhật. Tải lại trang để dùng tiếp.');
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('turns a 401 with an error code into that code', async () => {
    const api = createApi(async () => json({ error: 'invalid_credentials' }, 401));
    expect(await api.signIn('a', 'b')).toEqual({ ok: false, status: 401, error: 'invalid_credentials' });
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('reads Retry-After on a 429', async () => {
    const api = createApi(async () => json({ error: 'too_many_attempts' }, 429, { 'Retry-After': '7' }));
    expect(await api.signIn('a', 'b')).toEqual({ ok: false, status: 429, error: 'too_many_attempts', retryAfter: 7 });
  });

  it('UX-17: lets every code that has its own words through as itself, so the page never says only "something went wrong"', async () => {
    // Every case of errorText except the page's own codes and the default.
    const own = new Set(['unauthorized', 'forbidden', 'network', 'server', 'unknown', 'recovery_key', 'chat_blocked', 'location_stays', 'video_cannot_shrink']);
    const worded = [...textSource.matchAll(/case '([a-z_]+)'/g)].map((m) => m[1]!).filter((c) => !own.has(c));
    expect(worded).toContain('invalid_endpoint');
    for (const code of worded) {
      const failure = await createApi(async () => json({ error: code }, 400)).me();
      expect(failure, code).toMatchObject({ ok: false, error: code });
      if (!failure.ok) expect(errorText(failure), code).not.toBe(errorText({ ok: false, status: 400, error: 'unknown' }));
    }
  });

  it('UX-17: gives every request a time limit, a longer one for the owner\'s trims, and calls a request that ran out "network"', async () => {
    const limits: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => { limits.push(ms); return real(ms); });
    try {
      const seen: (AbortSignal | null | undefined)[] = [];
      const api = createApi(async (_url, init) => { seen.push(init?.signal); return json({}); });
      await api.me();
      await api.trimMessages({ before: '2026-01-01T00:00:00Z', where: 'all', announcements: false }, 'Delete');
      await api.trimFiles({ before: '2026-01-01T00:00:00Z', kind: 'all', where: 'all', announcements: false, minBytes: null }, 'Delete');
      expect(limits).toEqual([REQUEST_TIMEOUT_MS, 300_000, 300_000]);
      expect(seen.every((s) => s instanceof AbortSignal)).toBe(true);
    } finally { spy.mockRestore(); }
    const late = createApi(async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); });
    expect(await late.me()).toEqual({ ok: false, status: 0, error: 'network' });
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('calls a 401 without a body "unauthorized" and a 403 "forbidden"', async () => {
    expect(await createApi(async () => new Response(null, { status: 401 })).me()).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await createApi(async () => new Response(null, { status: 403 })).me()).toMatchObject({ ok: false, error: 'forbidden' });
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('calls a server error "server" and a dropped connection "network"', async () => {
    expect(await createApi(async () => new Response('<html>', { status: 502 })).me()).toMatchObject({ ok: false, error: 'server' });
    expect(await createApi(async () => { throw new TypeError('Failed to fetch'); }).me()).toMatchObject({ ok: false, error: 'network' });
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('treats 204 as success without a body', async () => {
    expect(await createApi(async () => new Response(null, { status: 204 })).signOut()).toEqual({ ok: true, data: undefined });
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('INV-14: sends a link\'s secret in a header, in no address', async () => {
    const fetchFn = vi.fn(async () => json({}));
    const api = createApi(fetchFn);
    await api.peekInvite('tok-1'); await api.join('tok-1', { gomId: 'a', password: 'b', displayName: 'c', acceptTerms: true, acceptTransfer: true, termsVersion: '2026-12-24' });
    await api.peekReset('tok-2'); await api.reset('tok-2', 'new password');

    const calls = fetchFn.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url, init]) => [init.method, url, (init.headers as Record<string, string>)['Gom-Link']])).toEqual([
      ['GET', '/api/join', 'tok-1'], ['POST', '/api/join', 'tok-1'], ['GET', '/api/reset', 'tok-2'], ['POST', '/api/reset', 'tok-2']]);
  });

  it('ACC-26: the account notices are read, dismissed and answered at their own addresses', async () => {
    const fetchFn = vi.fn(async () => json([]));
    const api = createApi(fetchFn);
    await api.accountNotices(); await api.dismissNotice('n1'); await api.notMe('n1', 'secret one');

    const calls = fetchFn.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url, init]) => [init.method, url])).toEqual([['GET', '/api/me/notices'], ['POST', '/api/me/notices/n1/ok'], ['POST', '/api/me/notices/n1/not-me']]);
    expect(JSON.parse(calls[2]![1].body as string)).toEqual({ password: 'secret one' });
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('uses the right verb and path for each call', async () => {
    const fetchFn = vi.fn(async () => json([]));
    const api = createApi(fetchFn);
    await api.sessions(); await api.endSession('s1', 'secret one'); await api.createInvite(); await api.createInvite({ days: 30, uses: 0 }); await api.invites();
    await api.revokeInvite('i1'); await api.members(); await api.resetLink('mom', false); await api.signOut();
    const bodies = fetchFn.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body);
    expect(JSON.parse(bodies[1] as string)).toEqual({ password: 'secret one' });
    expect(bodies[2]).toBeUndefined();
    expect(JSON.parse(bodies[3] as string)).toEqual({ days: 30, uses: 0 });
    const calls = fetchFn.mock.calls.map((c) => { const [url, init] = c as unknown as [string, RequestInit]; return `${init.method ?? 'GET'} ${url}`; });
    expect(calls).toEqual([
      'GET /api/sessions', 'DELETE /api/sessions/s1', 'POST /api/invites', 'POST /api/invites', 'GET /api/invites',
      'DELETE /api/invites/i1', 'GET /api/users', 'POST /api/users/mom/reset-link', 'DELETE /api/session',
    ]);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('asks for the newest page, the page before one, and a jump back to a message', async () => {
    const fetchFn = vi.fn(async () => json({ messages: [], hasMore: false, lastSeq: 0 }));
    const api = createApi(fetchFn);
    await api.history('c1'); await api.history('c1', 51); await api.history('c1', 51, 'm9');
    expect(fetchFn.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual([
      '/api/conversations/c1/messages', '/api/conversations/c1/messages?before=51', '/api/conversations/c1/messages?before=51&to=m9',
    ]);
  });
});

describe('api: voice calls', () => {
  it('CAL-18: sends each call step to its address, with the protocol version on a start and an answer', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApi(fetchFn as unknown as typeof fetch);
    await api.callServers({ conversationId: 'c1' });
    await api.callServers({ callId: 'k1' });
    await api.startCall('c1', 'client-1', 'v=0 offer', false);
    await api.getCall('k1');
    await api.acceptCall('k1', 'v=0 answer');
    await api.declineCall('k1');
    await api.hangUp('k1');
    await api.callSdp('k1', 'offer', 'v=0 again');
    await api.callAlive('k1');
    const calls = (fetchFn.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body as string) : undefined]);
    expect(calls).toEqual([
      ['POST', '/api/calls/relay', { conversationId: 'c1' }],
      ['POST', '/api/calls/relay', { callId: 'k1' }],
      ['POST', '/api/calls', { conversationId: 'c1', clientId: 'client-1', sdp: 'v=0 offer', v: 1, video: false }],
      ['GET', '/api/calls/k1', undefined],
      ['POST', '/api/calls/k1/accept', { sdp: 'v=0 answer', v: 1 }],
      ['POST', '/api/calls/k1/decline', undefined],
      ['POST', '/api/calls/k1/hangup', undefined],
      ['POST', '/api/calls/k1/sdp', { type: 'offer', sdp: 'v=0 again' }],
      ['POST', '/api/calls/k1/alive', undefined],
    ]);
  });

  it('CAL-9: a hang-up as the page closes is let finish after it (keepalive); others are not', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createApi(fetchFn as unknown as typeof fetch);
    await api.hangUp('k1', true);
    await api.hangUp('k1');
    const inits = (fetchFn.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => init.keepalive);
    expect(inits).toEqual([true, undefined]);
  });

  // no requirement: a photo on a slow line takes longer than an ordinary request may
  it('gives an upload of a picture, cover or sticker the long time limit', async () => {
    const limits: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => { limits.push(ms); return real(ms); });
    try {
      const api = createApi(async () => json({}));
      const photo = new Blob(['x']);
      const crop = { x: 0, y: 0, size: 1 } as never;
      await api.setAvatar(photo, crop);
      await api.setCover(photo, crop);
      await api.setGroupAvatar('g1', photo, crop);
      await api.addSticker('p1', photo);
      expect(limits).toEqual([300_000, 300_000, 300_000, 300_000]);
    } finally { spy.mockRestore(); }
  });

  it('UX-17: a proxy\'s plain 413 reads as too large on a picture too, not only on a file', async () => {
    const api = createApi(async () => new Response('<html>413 Request Entity Too Large</html>', { status: 413 }));
    const refused = await api.addSticker('p1', new Blob(['x']));
    expect(refused).toMatchObject({ ok: false, status: 413, error: 'too_large' });
  });

  it('UX-17: says in words why a call could not be made', () => {
    expect(errorText({ ok: false, status: 409, error: 'cannot_take_calls' })).toBe('Người này đang không mở Gom nên chưa nhận được cuộc gọi. Hãy thử lại sau.');
    expect(errorText({ ok: false, status: 409, error: 'in_call' })).toBe('Bạn đang trong một cuộc gọi khác.');
  });
});

describe('api: uploading a picture or a file', () => {
  class FakeXhr {
    method = ''; url = ''; headers: Record<string, string> = {}; withCredentials = false; sent: unknown = null;
    status = 0; responseText = '';
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
    onload: (() => void) | null = null; onerror: (() => void) | null = null; ontimeout: (() => void) | null = null; onabort: (() => void) | null = null;
    aborted = false;
    abort() { this.aborted = true; this.onabort?.(); }
    open(method: string, url: string) { this.method = method; this.url = url; }
    setRequestHeader(k: string, v: string) { this.headers[k] = v; }
    send(body: unknown) { this.sent = body; }
  }
  const make = () => { const x = new FakeXhr(); return { x, api: createApi(vi.fn(), () => x as unknown as XMLHttpRequest) }; };
  const file = Object.assign(new Blob([new Uint8Array([1, 2, 3])]), { name: 'ảnh nghỉ hè.jpg' });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('posts the raw bytes with the name in the query, reports progress, and gives back the attachment', async () => {
    const { x, api } = make();
    const seen: number[] = [];
    const pending = api.upload('c1', file, (f) => seen.push(f));
    x.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 });
    x.upload.onprogress!({ lengthComputable: false, loaded: 2, total: 0 });
    x.status = 201; x.responseText = JSON.stringify({ id: 'a1', kind: 'image', name: 'x.webp', size: 3, width: 1, height: 1 });
    x.onload!();
    const result = await pending;
    expect(x.method).toBe('POST');
    expect(x.url).toBe(`/api/conversations/c1/attachments?name=${encodeURIComponent('ảnh nghỉ hè.jpg')}`);
    expect(x.withCredentials).toBe(true);
    expect(x.headers['Content-Type']).toBe('application/octet-stream');
    expect(x.headers['Gom-Page-Version']).toBe('1');
    expect(x.sent).toBe(file);
    expect(seen).toEqual([0.25]);
    expect(result).toEqual({ ok: true, data: { id: 'a1', kind: 'image', name: 'x.webp', size: 3, width: 1, height: 1 } });
  });

  it('UX-17: turns the server\'s reason, a proxy\'s plain 413, and a lost connection into an error', async () => {
    let r = make();
    let pending = r.api.upload('c1', file, () => undefined);
    r.x.status = 422; r.x.responseText = '{"error":"invalid_image"}'; r.x.onload!();
    expect(await pending).toMatchObject({ ok: false, status: 422, error: 'invalid_image' });

    r = make(); pending = r.api.upload('c1', file, () => undefined);
    r.x.status = 413; r.x.responseText = '<html>too big</html>'; r.x.onload!();
    expect(await pending).toMatchObject({ ok: false, status: 413, error: 'too_large' });

    r = make(); pending = r.api.upload('c1', file, () => undefined);
    r.x.status = 502; r.x.responseText = ''; r.x.onload!();
    expect(await pending).toMatchObject({ ok: false, error: 'server' });

    r = make(); pending = r.api.upload('c1', file, () => undefined);
    r.x.status = 401; r.x.responseText = '{}'; r.x.onload!();
    expect(await pending).toMatchObject({ ok: false, error: 'unauthorized' });

    r = make(); pending = r.api.upload('c1', file, () => undefined);
    r.x.onerror!();
    expect(await pending).toEqual({ ok: false, status: 0, error: 'network' });
  });

  it('E2E-73: a sealed upload says only its kind, no name, and its bytes come back as bytes', async () => {
    const { x, api } = make();
    void api.uploadSealed('c1', 'image', new Blob(['xx']), () => undefined);
    expect(x.url).toBe('/api/conversations/c1/attachments?sealed=true&kind=image');
    const fetch = vi.fn(async (_url: string) => new Response(new Uint8Array([1, 2, 3])));
    const got = await createApi(fetch as unknown as typeof globalThis.fetch).sealedBytes('a1', true);
    expect(got).toEqual({ ok: true, data: new Uint8Array([1, 2, 3]) });
    expect(fetch.mock.calls[0]![0]).toBe('/api/attachments/a1/thumb');
  });

  it('UX-17: gives up on an upload when nothing has moved for a minute, but not while it keeps moving', async () => {
    vi.useFakeTimers();
    try {
      const { x, api } = make();
      const pending = api.upload('c1', file, () => undefined);
      vi.advanceTimersByTime(UPLOAD_STALL_MS - 1000);
      x.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 });   // moving: the wait starts again
      vi.advanceTimersByTime(UPLOAD_STALL_MS - 1000);
      expect(x.aborted).toBe(false);
      vi.advanceTimersByTime(2000);
      expect(x.aborted).toBe(true);
      expect(await pending).toEqual({ ok: false, status: 0, error: 'network' });
    } finally { vi.useRealTimers(); }
  });

  it('UX-17: gives up on an upload that never moves at all', async () => {
    vi.useFakeTimers();
    try {
      const { x, api } = make();
      const pending = api.upload('c1', file, () => undefined);
      vi.advanceTimersByTime(UPLOAD_STALL_MS + 1);
      expect(x.aborted).toBe(true);
      expect(await pending).toMatchObject({ error: 'network' });
    } finally { vi.useRealTimers(); }
  });

  // no requirement: a timer or listener cleaned up
  it('an upload that ends in time leaves no timer to abort it later', async () => {
    vi.useFakeTimers();
    try {
      const { x, api } = make();
      const pending = api.upload('c1', file, () => undefined);
      x.status = 201; x.responseText = JSON.stringify({ id: 'a1', kind: 'file', name: 'x', size: 3, width: null, height: null }); x.onload!();
      await pending;
      vi.advanceTimersByTime(UPLOAD_STALL_MS * 2);
      expect(x.aborted).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('sends the upload ids with a message only when there are some', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 }));
    const api = createApi(fetchFn);
    await api.send('c1', 'k1', 'hi', undefined, ['a', 'b']);
    await api.send('c1', 'k2', 'hi');
    const bodies = fetchFn.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string));
    expect(bodies[0]).toMatchObject({ attachments: ['a', 'b'] });
    expect('attachments' in bodies[1]).toBe(false);
  });
});


describe('who is signed in, asked as a page starts', () => {
  const asked = (fetchFn: ReturnType<typeof vi.fn>) => fetchFn.mock.calls.filter(([url, init]) => url === '/api/me' && (init as RequestInit).method === 'GET').length;
  const server = (status = 200) => vi.fn(async (_url: string, init: RequestInit) => init.method === 'GET' ? json({ gomId: 'me' }, status) : new Response(null, { status: 204 }));
  afterEach(() => vi.useRealTimers());

  // no requirement: how soon a page is drawn; each part of it that asks would otherwise wait for a trip of its own
  it('asks once for the parts of a page that ask one after another', async () => {
    const fetchFn = server();
    const api = createApi(fetchFn as unknown as typeof fetch);
    await api.me(true);
    expect(await api.me(true)).toEqual({ ok: true, data: { gomId: 'me' } });
    expect(asked(fetchFn)).toBe(1);
  });

  // no requirement: how soon a page is drawn; an answer shared at the start must not outlive what could change it
  it.each([
    ['something was changed', async (api: ReturnType<typeof createApi>) => { await api.signOut(); }, 200],
    ['a few seconds have passed', async () => { vi.setSystemTime(Date.now() + 3000); }, 200],
    ['the answer was no', async () => undefined, 500],
  ])('asks again once %s', async (_, happen, status) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetchFn = server(status);
    const api = createApi(fetchFn as unknown as typeof fetch);
    await api.me(true);
    await happen(api);
    await api.me(true);
    expect(asked(fetchFn)).toBe(2);
  });

  // no requirement: a colour or a language changed on another device is heard at the next ask
  it('asks anew for every other part, however soon', async () => {
    const fetchFn = server();
    const api = createApi(fetchFn as unknown as typeof fetch);
    await api.me(true);
    await api.me();
    expect(asked(fetchFn)).toBe(2);
  });
});
