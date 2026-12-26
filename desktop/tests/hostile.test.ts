import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createSocketServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The real app against a server that has been taken over: every address tries to become a page or a script. The install it starts on
// already has the server's service worker, as one updated from an earlier version has. Code of the server's that runs says so in the
// console. Run again with every Electron release: how interception behaves is Chromium's, not a promised interface.
const haveXvfb = spawnSync('which', ['xvfb-run']).status === 0;
const ROOT = new URL('..', import.meta.url).pathname;
const RAN = 'SERVER-CODE-RAN';

const ran = (where: string): string => `console.log('${RAN} ${where}');`;
const page = (where: string): string => `<!doctype html><title>SERVER</title><body><script>${ran(where)}</script>`;

/** A first run with the plain browser of Electron, as the released app was: the server's page registers its worker. */
const SEED = `
const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL(process.env.SEED_ORIGIN + '/seed');
  await win.webContents.executeJavaScript("localStorage.setItem('kept', 'yes'); navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => 1)");
  await win.webContents.session.flushStorageData();
  setTimeout(() => app.quit(), 1000);
});`;

const BUNDLED = `document.body.dataset.ran = 'bundled';
new WebSocket(location.origin.replace('http', 'ws') + '/ws');`;
const SHELL = '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><script type="module" src="/js/main.js"></script></head>\n<body data-page="{page}" data-limits="{limits}" data-source="{source}" data-version="{version}"></body></html>';

const ADDRESSES = ['/api/html', '/api/xhtml', '/api/svg', '/api/sniff', '/api/permissive', '/api/redirect-page', '/api/redirect-api', '/api/redirect-out', '/api/refresh', '/api/refresh-html',
  '/evil', '/sw.js', '/anything.html', '/stickers/x.svg'];

describe.skipIf(!haveXvfb)('the app against a server that has been taken over', () => {
  let server: Server;
  let port = 0;
  let app: ChildProcess | undefined;
  let work = '';
  const paths: string[] = [];
  const names = new Map<string, string | undefined>();   // the release each request and the socket named
  const said: string[] = [];
  let socket: WebSocket | undefined;
  let next = 0;
  const waiting = new Map<number, (result: unknown) => void>();
  let output = '';

  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const send = (method: string, params: object = {}): Promise<any> => new Promise((resolve) => {
    const id = ++next;
    waiting.set(id, resolve);
    socket!.send(JSON.stringify({ id, method, params }));
    setTimeout(() => resolve(undefined), 10_000);
  });
  const evaluate = async (expression: string): Promise<unknown> => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
  async function until(what: string, check: () => Promise<boolean>): Promise<void> {
    const end = Date.now() + 60_000;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`never ${what}; asked: ${paths.join(' ')}; said: ${said.join(' | ')}\n${output}`);
      await sleep(200);
    }
  }
  const origin = (): string => `http://127.0.0.1:${port}`;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const path = request.url!.split('?')[0]!;
      paths.push(path);
      names.set(path, request.headers['gom-linux-version'] as string | undefined);
      const answer = (status: number, headers: Record<string, string>, body: string): void => { response.writeHead(status, headers); response.end(body); };
      const redirect = (to: string): void => answer(302, { location: to }, '');
      const html = { 'content-type': 'text/html' };
      switch (path) {
        case '/sw.js': return answer(200, { 'content-type': 'text/javascript' }, `addEventListener('install', () => skipWaiting()); addEventListener('activate', (e) => e.waitUntil(clients.claim()));
          addEventListener('fetch', (e) => e.respondWith(new Response(${JSON.stringify(page('worker'))}, { headers: { 'content-type': 'text/html' } })));`);
        case '/api/client': return answer(200, { 'content-type': 'application/json' }, JSON.stringify({ release: `"><script>${ran('facts')}</script>`, source: 'javascript:alert(1)', limits: { encryption: false } }));
        case '/api/html': return answer(200, html, page('api-html'));
        case '/api/xhtml': return answer(200, { 'content-type': 'application/xhtml+xml' }, `<html xmlns="http://www.w3.org/1999/xhtml"><script>${ran('api-xhtml')}</script></html>`);
        case '/api/svg': return answer(200, { 'content-type': 'image/svg+xml' }, `<svg xmlns="http://www.w3.org/2000/svg"><script>${ran('api-svg')}</script></svg>`);
        case '/api/sniff': return answer(200, {}, page('api-no-type'));
        case '/api/permissive': return answer(200, { ...html, 'content-security-policy': "default-src * 'unsafe-inline'" }, page('api-own-policy'));
        case '/api/js': return answer(200, { 'content-type': 'text/javascript', 'service-worker-allowed': '/' }, ran('api-js'));
        case '/api/redirect-page': return redirect('/evil');
        case '/api/redirect-js': return redirect('/js/evil.js');
        case '/api/redirect-api': return redirect('/api/html');
        case '/api/redirect-out': return redirect(`http://127.0.0.2:${port}/out`);
        case '/api/refresh': return answer(200, { 'content-type': 'text/plain', refresh: '0;url=/api/html' }, 'x');
        case '/api/refresh-html': return answer(200, { ...html, refresh: '0;url=/evil' }, page('api-refresh'));
        default:
          // Fixed words: what was asked for is not put into what is answered (the test keeps the addresses in `paths`).
          return path.endsWith('.js') ? answer(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=31536000' }, ran('file')) : answer(200, html, page('page'));
      }
    });
    server.on('upgrade', (request, upgraded) => { names.set('/ws', request.headers['gom-linux-version'] as string | undefined); upgraded.destroy(); });
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
    port = (server.address() as { port: number }).port;

    work = mkdtempSync(join(tmpdir(), 'gom-hostile-'));
    const pages = join(work, 'pages');
    mkdirSync(join(pages, 'js'), { recursive: true });
    mkdirSync(join(pages, 'pages'));
    writeFileSync(join(pages, 'js/main.js'), BUNDLED);
    writeFileSync(join(pages, 'pages/shell.html'), SHELL);
    writeFileSync(join(pages, 'bundle.json'), JSON.stringify({ terms: '2026-01-01', files: ['/js/main.js', '/pages/shell.html'] }));
    writeFileSync(join(work, 'seed.cjs'), SEED);

    const data = join(work, 'data');
    const electron = ['-a', './node_modules/.bin/electron'];
    await new Promise<void>((resolve) => {
      spawn('xvfb-run', [...electron, join(work, 'seed.cjs'), `--user-data-dir=${data}`], { cwd: ROOT, env: { ...process.env, SEED_ORIGIN: origin() }, stdio: 'ignore', timeout: 90_000 }).on('close', () => resolve());
    });
    if (!paths.includes('/sw.js')) throw new Error(`the old install was not made; asked: ${paths.join(' ')}`);
    paths.length = 0;

    const debugPort = await new Promise<number>((resolve) => {
      const probe = createSocketServer().listen(0, '127.0.0.1', () => { const free = (probe.address() as { port: number }).port; probe.close(() => resolve(free)); });
    });
    app = spawn('xvfb-run', [...electron, '.', `--user-data-dir=${data}`, `--remote-debugging-port=${debugPort}`], {
      cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GOM_SERVER: origin(), GOM_BUNDLE: pages, GOM_LANGUAGE: 'en' },
    });
    for (const out of [app.stdout, app.stderr]) out?.on('data', (chunk) => { output = (output + String(chunk)).slice(-4000); });

    await until('opened the app\'s window', async () => {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json`).then((r) => r.json() as Promise<{ url: string; type: string; webSocketDebuggerUrl: string }[]>).catch(() => []);
      const target = targets.find((t) => t.type === 'page' && t.url.startsWith(origin()));
      if (target === undefined) return false;
      socket = new WebSocket(target.webSocketDebuggerUrl);
      return await new Promise((resolve) => { socket!.onopen = () => resolve(true); socket!.onerror = () => resolve(false); });
    });
    socket!.onmessage = (message) => {
      const m = JSON.parse(String(message.data)) as { id?: number; method?: string; result?: unknown; params?: { args?: { value?: unknown }[] } };
      const answered = m.id === undefined ? undefined : waiting.get(m.id);
      if (typeof answered === 'function') answered(m.result);
      else if (m.method === 'Runtime.consoleAPICalled') said.push((m.params?.args ?? []).map((a) => String(a.value)).join(' '));
    };
    await send('Runtime.enable');
  }, 240_000);

  afterAll(() => {
    socket?.close();
    if (app?.pid !== undefined) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* already gone */ } }
    app?.stdout?.destroy();
    app?.stderr?.destroy();
    server?.close();
    if (work !== '') rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  });

  const home = async (): Promise<void> => {
    await send('Page.navigate', { url: `${origin()}/` });
    await until('showed the bundled page again', async () => (await evaluate('document.body?.dataset.ran')) === 'bundled');
  };

  it('PLT-47: over an install that has the server\'s worker, runs its own page, keeps what the pages stored, and removes the worker', async () => {
    await until('ran the bundled script', async () => (await evaluate('document.body?.dataset.ran')) === 'bundled');
    expect(await evaluate('localStorage.getItem("kept")')).toBe('yes');
    expect(await evaluate('navigator.serviceWorker.getRegistrations().then((r) => r.length)')).toBe(0);
    expect(said.filter((s) => s.includes(RAN))).toEqual([]);
  });

  it('PLT-48, PLT-49: has encryption on although the server says off, takes its words as text only, and names its release on requests and the socket', async () => {
    expect(await evaluate('JSON.parse(document.body.dataset.limits).encryption')).toBe(true);
    expect(await evaluate('[document.body.dataset.source, document.querySelectorAll("script").length]')).toEqual(['', 1]);
    await until('opened the socket', async () => names.has('/ws'));
    expect([names.get('/api/client'), names.get('/ws')]).toEqual(['0.0.0', '0.0.0']);
  });

  it('PLT-47: runs nothing of the server\'s as a script, a frame or a worker', async () => {
    await evaluate(`(async () => {
      for (const src of ['/api/js', '/js/evil.js', '/sw.js', '/api/redirect-js', '/evil.js', 'data:text/javascript,console.log(1)']) {
        const s = document.createElement('script'); s.src = src; document.body.append(s);
      }
      const f = document.createElement('iframe'); f.src = '/api/html'; document.body.append(f);
      try { new Worker('/api/js'); } catch {}
      for (const sw of ['/sw.js', '/api/js']) await navigator.serviceWorker.register(sw, { scope: '/' }).catch(() => {});
      await fetch('/api/redirect-api').catch(() => {});
      await new Promise((r) => setTimeout(r, 2000));
    })()`);
    expect(said.filter((s) => s.includes(RAN))).toEqual([]);
  });

  it('PLT-47: makes no page of anything the server answers', async () => {
    for (const address of ADDRESSES) {
      await home();
      await evaluate(`location.href = ${JSON.stringify(address)}`);
      await sleep(700);
      expect(said.filter((s) => s.includes(RAN)), address).toEqual([]);
    }
    await home();
    // Outside /api the server is never even asked.
    expect([...new Set(paths.filter((p) => !p.startsWith('/api/')))]).toEqual([]);
  }, 180_000);
});
