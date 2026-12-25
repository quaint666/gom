/** The service worker (`wwwroot/sw.js`), run in a sandbox of its own with a pretend `self`. */
import { vi } from 'vitest';
import type { Asked } from '../Scripts/e2e/notice.js';
import swSource from '../wwwroot/sw.js?raw';

type Notice = (asked: Asked) => Promise<string | null>;

export function worker(windows: Array<{ url: string; focus: () => Promise<unknown>; navigate?: (u: string) => Promise<unknown>; focused?: boolean; visibilityState?: string; postMessage?: unknown }> = [], fetchFn: (r: unknown) => Promise<unknown> = async () => new Response(''), kept: string[] = [], notice?: Notice) {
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
    gomNotice: undefined as Notice | undefined,
  };
  const caches = {
    match: async (key: string | { url: string }) => (typeof key === 'string' ? `kept ${key}` : kept.includes(key.url) ? `kept ${key.url}` : undefined),
    open: async () => ({ put: async () => undefined }),
  };
  // The built script the worker loads is stood in for: it gives the worker the function that opens an encrypted message.
  const importScripts = (): void => { self.gomNotice = notice; };
  new Function('self', 'caches', 'fetch', 'importScripts', swSource)(self, caches, fetchFn, importScripts);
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
