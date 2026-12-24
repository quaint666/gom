import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { UpdateDeps } from '../Scripts/update.js';
import { flush } from './helpers.js';

/** The real start of the page (`main.ts`) inside a made-up Android app, watching what it asks of the server and of the update watcher. */

const watched = vi.hoisted(() => ({ busy: (() => false) as () => boolean }));
vi.mock('../Scripts/update.js', async (original) => ({
  ...await original<typeof import('../Scripts/update.js')>(),
  watchForUpdate: (deps: UpdateDeps) => { watched.busy = deps.busy; return { heard: () => undefined, tooOld: () => undefined }; },
}));

const sent: Array<[string, string]> = [];

beforeAll(async () => {
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) {
      if ((JSON.parse(message) as { t: string }).t === 'hello') queueMicrotask(() => port.onmessage?.({ data: JSON.stringify({ t: 'hello', app: '3.7.0', push: true, permission: 'granted', fid: 'fid-1' }) }));
    },
  };
  Object.assign(window, { gomApp: port });
  // Sent once already from this web view, under the session that has since ended.
  sessionStorage.setItem('gom.appRegistration', 'fid-1');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    sent.push([init?.method ?? 'GET', String(url)]);
    const body = String(url) === '/api/push' ? { key: 'k', subscribed: false, level: 'words' } : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
  document.body.innerHTML = '<div id="app"></div>';
  await import('../Scripts/main.js');
  await flush();
});

describe('the page as it starts in the Android app', () => {
  it('NOT-7: registers the app for a new sign-in, though this web view sent the same id before', async () => {
    await vi.waitFor(() => expect(sent).toContainEqual(['PUT', '/api/push/fcm']));
  });

  it('UX-7: holds the reload for a field that was filled in and no longer has the focus', () => {
    document.body.insertAdjacentHTML('beforeend', '<input type="text" name="title"><input type="checkbox">');
    const name = document.querySelector<HTMLInputElement>('input[name="title"]')!;
    expect(watched.busy()).toBe(false);
    name.focus();
    name.value = 'Nhóm nhà';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.focus();
    expect(watched.busy()).toBe(true);
    name.value = '';
    expect(watched.busy()).toBe(false);
    name.remove();
  });
});
