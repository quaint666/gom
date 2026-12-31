import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow, Session } from 'electron';
import { HEIC_WORKER, HEIC_WORKER_POLICY, INERT_POLICY, SHELL, decide, parseFacts, policyFor, refusedAnswer, renderShell, typeOf, type Facts, type Manifest } from './bundle.js';

/**
 * The server's origin, answered from the app's own copy of the pages (docs/desktop.md, "The app's own pages"). Two locks: the
 * window's requests are paused through the DevTools protocol and answered or let through (`installPages`), and, apart from it, no
 * page, script or style from the origin is accepted unless this process made it (`guardSession`), so if the first ever stops, a
 * load fails instead of taking the server's.
 */

export const VERSION_HEADER = 'Gom-Linux-Version';
/** Marks the answers this process made. It never leaves the process: those answers are not sent anywhere. */
const MARK = 'x-gom-bundled';
const nonce = randomBytes(16).toString('hex');
/** How long the facts are waited for before the server counts as away. */
const FACTS_TIMEOUT_MS = 10_000;

export interface Bundle { files: ReadonlySet<string>; terms: string; read(path: string): Buffer }

/** The pages as the build put them in `dir`, with their list (`bundle.json`). */
export function loadBundle(dir: string): Bundle {
  const manifest = JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8')) as Manifest;
  return { files: new Set(manifest.files), terms: manifest.terms, read: (path) => readFileSync(join(dir, path)) };
}

const sameServer = (address: string, server: string | null): URL | null => {
  if (server === null) return null;
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  return url.origin.replace(/^ws/, 'http') === server ? url : null;
};

/**
 * The second lock, and the app's name on what it sends. Electron keeps one listener per event and session, so this is set once,
 * and reads the server's origin each time.
 */
export function guardSession(session: Session, deps: { server(): string | null; version: string; log(line: string): void }): void {
  session.webRequest.onBeforeSendHeaders((details, done) => {
    if (sameServer(details.url, deps.server()) === null) { done({}); return; }
    done({ requestHeaders: { ...details.requestHeaders, [VERSION_HEADER]: deps.version } });
  });
  const DROPPED = ['content-security-policy', 'content-security-policy-report-only', 'x-content-type-options', 'link', 'refresh', 'service-worker-allowed'];
  session.webRequest.onHeadersReceived((details, done) => {
    const url = sameServer(details.url, deps.server());
    if (url === null || details.resourceType === 'webSocket') { done({}); return; }
    const headers = Object.entries(details.responseHeaders ?? {});
    const header = (name: string): string => headers.find(([k]) => k.toLowerCase() === name)?.[1][0] ?? '';
    const api = url.pathname.startsWith('/api/');
    const download = api && /^attachment/i.test(header('content-disposition'));
    const runs = ['mainFrame', 'subFrame', 'script', 'stylesheet'].includes(details.resourceType);
    if (runs && !download && header(MARK) !== nonce) {
      deps.log(`refused a ${details.resourceType} that the app did not make`);
      done({ cancel: true });
      return;
    }
    if (!api) { done({}); return; }
    if (details.statusCode >= 300 && details.statusCode < 400 && details.statusCode !== 304) { done({ cancel: true }); return; }
    const kept = headers.filter(([k]) => !DROPPED.includes(k.toLowerCase()));
    done({ responseHeaders: { ...Object.fromEntries(kept), 'Content-Security-Policy': [INERT_POLICY], 'X-Content-Type-Options': ['nosniff'] } });
  });
}

/**
 * What an earlier version of the app kept of the server's code: its service worker and that worker's files. Cookies, what the pages
 * stored and the keys are not touched.
 */
export const clearServerCode = (session: Session, server: string): Promise<void> => session.clearStorageData({ origin: server, storages: ['serviceworkers', 'cachestorage'] });

export interface PagesDeps {
  server: string;
  bundle: Bundle;
  fetch(url: string, init: RequestInit): Promise<Response>;
  log(line: string): void;
  /** Interception stopped while the window is there: it must not be used again. */
  onLost(): void;
  /** What `/api/client` said last for this server, as it came; `read` gives null when there is none. */
  memory: { read(): unknown; write(said: unknown): void };
  /** The server did not answer for a page that was already drawn from memory. */
  onAway(status: number): void;
}

interface Paused {
  requestId: string;
  request: { url: string; method: string };
  resourceType: string;
  responseStatusCode?: number;
  responseErrorReason?: string;
  responseHeaders?: { name: string; value: string }[];
}

/** Puts the first lock on a new window, before anything of the server's is loaded into it. Throws when it cannot. */
export async function installPages(win: BrowserWindow, deps: PagesDeps): Promise<void> {
  const { server, bundle } = deps;
  const policy = policyFor(server, [...bundle.files].filter((p) => p.endsWith('.js') && !p.startsWith('/js/')));
  const dbg = win.webContents.debugger;

  const fulfill = (requestId: string, status: number, type: string, body: Buffer | string, extra: Record<string, string> = {}) => dbg.sendCommand('Fetch.fulfillRequest', {
    requestId, responseCode: status, body: Buffer.from(body).toString('base64'),
    responseHeaders: Object.entries({
      'Content-Type': type, 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()', 'Cache-Control': 'no-store', [MARK]: nonce, ...extra,
    }).map(([name, value]) => ({ name, value })),
  });
  const plain = (requestId: string, status: number, words: string) => fulfill(requestId, status, 'text/plain; charset=utf-8', words);
  const fail = (requestId: string, errorReason: 'BlockedByClient' | 'Failed') => dbg.sendCommand('Fetch.failRequest', { requestId, errorReason });

  /** The first page of a window is drawn from what was kept, so that nothing waits for the server before it (PLT-60). */
  let first = true;

  /** Asked for each page, so a changed setting on the server shows at the next one, and kept. A status when there are none. */
  async function facts(): Promise<Facts | number> {
    try {
      const answer = await deps.fetch(`${server}/api/client`, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(FACTS_TIMEOUT_MS) });
      if (!answer.ok) return answer.status;
      const said: unknown = await answer.json();
      const read = parseFacts(said);
      if (read === null) return 502;
      deps.memory.write(said);
      return read;
    } catch { return 503; }
  }

  async function settings(): Promise<Facts | number> {
    const remembered = first ? parseFacts(deps.memory.read()) : null;
    first = false;
    if (remembered === null) return facts();
    void facts().then((now) => { if (typeof now === 'number') deps.onAway(now); });
    return remembered;
  }

  async function paused(event: Paused): Promise<void> {
    const { requestId, request, resourceType } = event;
    const url = new URL(request.url);
    if (url.origin !== server) { await fail(requestId, 'BlockedByClient'); return; }
    // Only /api is ever let through to the network, so only its answers come back here.
    if (event.responseStatusCode !== undefined || event.responseErrorReason !== undefined) {
      const disposition = event.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-disposition')?.value ?? '';
      const why = event.responseStatusCode === undefined ? null : refusedAnswer(event.responseStatusCode, resourceType, disposition);
      if (why !== null) { deps.log(`refused: ${why}`); await fail(requestId, 'BlockedByClient'); return; }
      // Passed on unchanged: headers changed here are lost once a webRequest listener is set, so that one sets them.
      await dbg.sendCommand('Fetch.continueRequest', { requestId });
      return;
    }
    const decision = decide({ path: url.pathname, method: request.method, type: resourceType }, bundle.files);
    switch (decision.do) {
      case 'network': await dbg.sendCommand('Fetch.continueRequest', { requestId, interceptResponse: true }); return;
      case 'file':
        await fulfill(requestId, 200, typeOf(decision.path), bundle.read(decision.path), decision.path === HEIC_WORKER ? { 'Content-Security-Policy': HEIC_WORKER_POLICY } : {});
        return;
      case 'moved': await fulfill(requestId, 302, 'text/plain', '', { Location: decision.to }); return;
      case 'refuse': deps.log(`refused: ${decision.why}`); await fail(requestId, 'BlockedByClient'); return;
      case 'missing': await plain(requestId, 404, 'not in this app'); return;
      case 'page': {
        const said = await settings();
        // The server's own "away" answers bring up the app's "cannot connect" page (`recovery.ts`).
        if (typeof said === 'number') { await plain(requestId, said, 'the server did not answer'); return; }
        await fulfill(requestId, 200, 'text/html; charset=utf-8', renderShell(bundle.read(SHELL).toString('utf8'), decision.page, said, bundle.terms));
      }
    }
  }

  dbg.attach('1.3');
  dbg.on('message', (_event, method, params) => {
    if (method !== 'Fetch.requestPaused') return;
    const event = params as Paused;
    paused(event).catch((error: unknown) => {
      deps.log(`could not answer a request: ${error instanceof Error ? error.name : 'error'}`);
      void fail(event.requestId, 'Failed').catch(() => undefined);
    });
  });
  dbg.on('detach', () => { if (!win.isDestroyed()) deps.onLost(); });
  // A worker already registered answers before interception is asked: the window skips it. Network.enable is not answered until the
  // window has a page process, so an empty page is loaded first.
  await win.loadURL('about:blank');
  await dbg.sendCommand('Network.enable');
  await dbg.sendCommand('Network.setBypassServiceWorker', { bypass: true });
  await dbg.sendCommand('Fetch.enable', { patterns: [{ urlPattern: `${server}/*`, requestStage: 'Request' }] });
}
