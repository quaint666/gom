import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { SHELL } from '../src/bundle.js';
import { guardSession, installPages } from '../src/intercept.js';

// The first lock, against a stand-in for Chromium's debugger: what is told to do with each paused request. What Chromium does with it is
// the hostile test's part, which needs a screen; this runs everywhere.
const SERVER = 'https://gom.example';
const PAGE = '<html><body data-page="{page}" data-limits="{limits}"></body></html>';
const files: Record<string, string> = { '/js/main.js': 'app code', '/css/gom.css': 'app style', '/theme-init.js': 'theme', '/js/heic-worker.js': 'worker', [SHELL]: PAGE };

type Command = { method: string; params: any };

async function installed({ client = () => new Response(JSON.stringify({ limits: { attachments: 10 }, release: '4.0.0' })) as Response | Promise<Response>, refuses = '', kept = null as unknown } = {}) {
  const commands: Command[] = [];
  const order: string[] = [];
  const lines: string[] = [];
  const onLost = vi.fn();
  const onAway = vi.fn();
  const memory = { said: kept, read: () => memory.said, write: vi.fn((said: unknown) => { memory.said = said; }) };
  const dbg = Object.assign(new EventEmitter(), {
    attach: (version: string) => { order.push(`attach ${version}`); },
    sendCommand: async (method: string, params: any = {}) => {
      commands.push({ method, params });
      order.push(method);
      if (method === refuses) throw new Error('no such request');
      return {};
    },
  });
  let destroyed = false;
  const win = { webContents: { debugger: dbg }, isDestroyed: () => destroyed, loadURL: async (url: string) => { order.push(`load ${url}`); } };
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => client());
  await installPages(win as never, {
    server: SERVER, bundle: { files: new Set(Object.keys(files)), terms: '2026-01-01', read: (path) => Buffer.from(files[path]!) }, fetch, log: (line) => lines.push(line), onLost, onAway, memory,
  });
  const setUp = commands.splice(0);
  /** Asks for an address as the window would, and gives what Chromium is told. */
  async function ask(url: string, resourceType: string, more: object = {}, method = 'GET'): Promise<Command[]> {
    commands.length = 0;
    dbg.emit('message', {}, 'Fetch.requestPaused', { requestId: 'r1', request: { url, method }, resourceType, ...more });
    await vi.waitFor(() => expect(commands.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    return [...commands];
  }
  const body = (command: Command) => Buffer.from(command.params.body, 'base64').toString();
  const header = (command: Command, name: string) => command.params.responseHeaders.find((h: { name: string }) => h.name === name)?.value as string | undefined;
  return { ask, body, header, setUp, order, lines, onLost, onAway, memory, fetch, dbg, destroy: () => { destroyed = true; } };
}
const refused = [{ method: 'Fetch.failRequest', params: { requestId: 'r1', errorReason: 'BlockedByClient' } }];

describe('the first lock', () => {
  it('PLT-47: is on before anything of the server’s is loaded, for every address of the server, and passes over an old worker', async () => {
    const { order, setUp } = await installed();
    expect(order).toEqual(['attach 1.3', 'load about:blank', 'Network.enable', 'Network.setBypassServiceWorker', 'Fetch.enable']);
    expect(setUp.find((c) => c.method === 'Network.setBypassServiceWorker')!.params).toEqual({ bypass: true });
    expect(setUp.find((c) => c.method === 'Fetch.enable')!.params).toEqual({ patterns: [{ urlPattern: `${SERVER}/*`, requestStage: 'Request' }] });
  });

  it('PLT-47: answers a script with the app’s own, under a policy that takes scripts from nowhere else', async () => {
    const { ask, body, header, fetch } = await installed();
    const [answer, ...more] = await ask(`${SERVER}/js/main.js?v=2`, 'Script');
    expect(more).toEqual([]);
    expect([answer!.method, answer!.params.responseCode, body(answer!)]).toEqual(['Fetch.fulfillRequest', 200, 'app code']);
    expect(header(answer!, 'Content-Type')).toBe('text/javascript; charset=utf-8');
    expect(header(answer!, 'X-Content-Type-Options')).toBe('nosniff');
    expect(header(answer!, 'Content-Security-Policy')).toContain(`script-src ${SERVER}/js/ ${SERVER}/theme-init.js;`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('PLT-47: gives the HEIC decoder its own narrow policy', async () => {
    const { ask, header } = await installed();
    const [answer] = await ask(`${SERVER}/js/heic-worker.js`, 'Script');
    expect(header(answer!, 'Content-Security-Policy')).toBe("default-src 'none'; script-src 'wasm-unsafe-eval'");
  });

  it('PLT-47: refuses another origin, a script from /api, and a write outside /api', async () => {
    const { ask, lines } = await installed();
    expect(await ask('https://evil.example/js/main.js', 'Script')).toEqual(refused);
    expect(await ask(`${SERVER}.evil.example/api/me`, 'XHR')).toEqual(refused);
    expect(await ask(`${SERVER}/api/js`, 'Script')).toEqual(refused);
    expect(await ask(`${SERVER}/sign-in`, 'Document', {}, 'POST')).toEqual(refused);
    // PLT-13: the log says what happened and no address.
    expect(lines.join()).not.toContain('gom.example');
  });

  it('PLT-47: says 404 itself for what the app does not have, and never asks the server', async () => {
    const { ask, fetch } = await installed();
    const [answer] = await ask(`${SERVER}/js/evil.js`, 'Script');
    expect([answer!.method, answer!.params.responseCode]).toEqual(['Fetch.fulfillRequest', 404]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('PLT-47: lets /api through, and looks at its answer before the page does', async () => {
    const { ask } = await installed();
    expect(await ask(`${SERVER}/api/me`, 'XHR')).toEqual([{ method: 'Fetch.continueRequest', params: { requestId: 'r1', interceptResponse: true } }]);
    const answered = (status: number, type = 'XHR', disposition?: string) => ask(`${SERVER}/api/x`, type,
      { responseStatusCode: status, responseHeaders: disposition === undefined ? [] : [{ name: 'Content-Disposition', value: disposition }] });
    const passed = [{ method: 'Fetch.continueRequest', params: { requestId: 'r1' } }];
    for (const status of [200, 299, 304, 400, 404, 500]) expect(await answered(status), String(status)).toEqual(passed);
    for (const status of [300, 301, 302, 307, 399]) expect(await answered(status), String(status)).toEqual(refused);
    expect(await answered(200, 'Document')).toEqual(refused);
    expect(await answered(200, 'Document', 'attachment; filename=a.pdf')).toEqual(passed);
    expect(await answered(200, 'Document', 'inline; filename=attachment')).toEqual(refused);
    // No answer at all: the page is told of the failure as it is.
    expect(await ask(`${SERVER}/api/x`, 'XHR', { responseErrorReason: 'ConnectionRefused' })).toEqual(passed);
  });

  it('PLT-48: makes a page from the app’s own shell, asking the server only for its facts, without the person’s cookies', async () => {
    const { ask, body, fetch } = await installed();
    const [answer] = await ask(`${SERVER}/settings`, 'Document');
    expect(answer!.params.responseCode).toBe(200);
    expect(body(answer!)).toContain('data-page="settings"');
    expect(body(answer!)).toContain('&quot;encryption&quot;:true');
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]).toMatchObject([`${SERVER}/api/client`, { credentials: 'omit', redirect: 'error' }]);
  });

  it('PLT-20: gives the page the status that brings up "cannot connect" when the server has no facts to give', async () => {
    const status = async (client: () => Response | Promise<Response>) => (await (await installed({ client })).ask(`${SERVER}/`, 'Document'))[0]!.params.responseCode as number;
    expect(await status(() => new Response('', { status: 530 }))).toBe(530);
    expect(await status(() => Promise.reject(new TypeError('refused')))).toBe(503);
    expect(await status(() => new Response('<html>a proxy’s page</html>'))).toBe(503);
    expect(await status(() => new Response('{"release":"4.0.0"}'))).toBe(502);
  });

  it('PLT-47: a request that could not be answered fails, and is not left to the network', async () => {
    const { ask, lines } = await installed({ refuses: 'Fetch.fulfillRequest' });
    expect((await ask(`${SERVER}/js/main.js`, 'Script')).at(-1)).toEqual({ method: 'Fetch.failRequest', params: { requestId: 'r1', errorReason: 'Failed' } });
    expect(lines).toEqual(['could not answer a request: Error']);
  });

  it('PLT-47: says when it has stopped while the window is there, and not when the window is gone', async () => {
    const { dbg, onLost, destroy } = await installed();
    dbg.emit('message', {}, 'Network.requestWillBeSent', {});
    dbg.emit('detach');
    expect(onLost).toHaveBeenCalledOnce();
    destroy();
    dbg.emit('detach');
    expect(onLost).toHaveBeenCalledOnce();
  });
});

describe('the second lock, at its edges', () => {
  const answer = (path: string, resourceType: string, statusCode = 200, responseHeaders: Record<string, string[]> = {}, server: string | null = SERVER) => {
    let received: (details: object, done: (answer: any) => void) => void = () => undefined;
    guardSession({ webRequest: { onBeforeSendHeaders: () => undefined, onHeadersReceived: (l: typeof received) => { received = l; } } } as never,
      { server: () => server, version: '1', log: () => undefined });
    let out: any;
    received({ url: new URL(path, `${SERVER}/`).href, resourceType, statusCode, responseHeaders }, (a) => { out = a; });
    return out;
  };

  it('PLT-47: every redirect of /api is refused, and only a redirect', () => {
    for (const status of [300, 301, 308, 399]) expect(answer('/api/me', 'xhr', status), String(status)).toEqual({ cancel: true });
    for (const status of [200, 299, 304, 400, 500]) expect(answer('/api/me', 'xhr', status), String(status)).not.toHaveProperty('cancel');
  });

  it('PLT-47: leaves the socket, another site and a picture of the server’s as they came', () => {
    expect(answer('/ws', 'webSocket', 101)).toEqual({});
    expect(answer('https://other.example/a.js', 'script')).toEqual({});
    expect(answer('/js/main.js', 'script', 200, {}, null)).toEqual({});
    expect(answer('/a.png', 'image', 200, { 'Content-Security-Policy': ['x'] })).toEqual({});
  });

  it('PLT-47: a download outside /api is not taken for one', () => {
    expect(answer('/evil.html', 'mainFrame', 200, { 'content-disposition': ['attachment'] })).toEqual({ cancel: true });
  });
});

describe('the server’s settings, kept from the last start', () => {
  const said = (attachments: number) => ({ limits: { attachments }, release: '4.0.0' });
  const answers = (attachments: number) => () => new Response(JSON.stringify(said(attachments)));
  const page = async (app: Awaited<ReturnType<typeof installed>>) => app.body((await app.ask(`${SERVER}/`, 'Document'))[0]!);

  it('PLT-60: the first page is drawn from them without waiting for the server', async () => {
    const app = await installed({ kept: said(3), client: () => new Promise<Response>(() => undefined) });
    expect(await page(app)).toContain('&quot;attachments&quot;:3');
  });

  it('PLT-60: what the server says now is kept for the next start, and drawn from the second page on', async () => {
    const app = await installed({ kept: said(3), client: answers(7) });
    expect(await page(app)).toContain('&quot;attachments&quot;:3');
    await vi.waitFor(() => expect(app.memory.said).toEqual(said(7)));
    expect(await page(app)).toContain('&quot;attachments&quot;:7');
  });

  it('PLT-60: with nothing kept, or what cannot be read, the first page waits for the server and keeps what it says', async () => {
    for (const kept of [null, { nonsense: true }]) {
      const app = await installed({ kept, client: answers(5) });
      expect(await page(app)).toContain('&quot;attachments&quot;:5');
      expect(app.memory.said).toEqual(said(5));
    }
  });

  it('PLT-20: a server that does not answer is still said, after a first page drawn from what was kept', async () => {
    const app = await installed({ kept: said(3), client: () => Promise.reject(new TypeError('refused')) });
    await page(app);
    await vi.waitFor(() => expect(app.onAway).toHaveBeenCalledWith(503));
    expect(app.memory.said).toEqual(said(3));
  });
});
