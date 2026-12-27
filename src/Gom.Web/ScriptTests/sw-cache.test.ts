/** What the service worker takes on itself and what it keeps (`wwwroot/sw.js`), over a cache of the test's own. */
import { describe, expect, it, vi } from 'vitest';
import swSource from '../wwwroot/sw.js?raw';

const ORIGIN = 'https://gom.test';
const KEPT = ['/offline.html', '/offline.js', '/css/gom.css', '/icon.svg'];

function worker(fetchFn: (r: unknown) => Promise<Response> = async () => new Response('file')) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const store = new Map<string, Set<string>>([['gom-old', new Set(['/js/old.js'])]]);
  const caches = {
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
    open: async (name: string) => {
      const files = store.get(name) ?? new Set<string>();
      store.set(name, files);
      return { put: async (request: { url: string }) => { files.add(request.url); }, addAll: async (all: string[]) => { for (const one of all) files.add(one); } };
    },
    match: async () => undefined,
  };
  const self = { location: { origin: ORIGIN }, addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; }, skipWaiting: async () => undefined, clients: { claim: async () => undefined } };
  new Function('self', 'caches', 'fetch', 'importScripts', swSource)(self, caches, fetchFn, () => undefined);
  const fire = async (type: string, event: Record<string, unknown> = {}) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]!({ ...event, waitUntil: (p: Promise<unknown>) => { done = p; } });
    await done;
  };
  const answer = (url: string, mode = 'no-cors') => {
    let given: Promise<Response> | undefined;
    listeners['fetch']!({ request: { method: 'GET', headers: new Headers(), url, mode }, respondWith: (p: Promise<Response>) => { given = p; } });
    return given;
  };
  const kept = () => [...store.values()].flatMap((files) => [...files]);
  return { fire, answer, kept, store };
}

describe('what the service worker leaves alone and what it keeps', () => {
  it.each([
    ['the server’s own answers', `${ORIGIN}/api/conversations`, 'cors'],
    ['a file of a message opened as a page', `${ORIGIN}/api/attachments/a1`, 'navigate'],
    ['the socket’s address', `${ORIGIN}/ws`, 'navigate'],
    ['another site’s page', 'https://elsewhere.test/page', 'navigate'],
    ['another site’s script', 'https://elsewhere.test/js/x.js', 'no-cors'],
  ])('PLT-4: is not taken on: %s', (_, url, mode) => {
    expect(worker().answer(url, mode)).toBeUndefined();
  });

  it('PLT-4: keeps a script that came, and not an answer that says there is none', async () => {
    const found = worker();
    await found.answer(`${ORIGIN}/js/app.1.js`);
    await vi.waitFor(() => expect(found.kept()).toContain(`${ORIGIN}/js/app.1.js`));
    const missing = worker(async () => new Response('no', { status: 404 }));
    await missing.answer(`${ORIGIN}/js/gone.js`);
    await new Promise((r) => setTimeout(r, 0));
    expect(missing.kept()).not.toContain(`${ORIGIN}/js/gone.js`);
  });

  it('PLT-4: keeps the "no connection" page and what it is drawn with from the start', async () => {
    const w = worker();
    await w.fire('install');
    for (const file of KEPT) expect(w.kept()).toContain(file);
  });

  // no requirement: "Tải lại Gom" in Settings starts the kept files over
  it('asked to start over, drops what it kept, fetches the first files again and says when', async () => {
    const w = worker();
    const port = { postMessage: vi.fn() };
    await w.fire('message', { data: 'refresh', ports: [port] });
    expect(w.kept()).not.toContain('/js/old.js');
    expect(w.kept()).toEqual(KEPT);
    expect(port.postMessage).toHaveBeenCalledWith('done');
  });
});
