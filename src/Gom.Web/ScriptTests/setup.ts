// The same time zone wherever the tests run (a date drawn on the page depends on it).
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env['TZ'] = 'UTC';

import 'preact/debug';
import { options } from 'preact';
import { afterEach, vi } from 'vitest';
import { staleParts } from './stale-rows.js';

// Preact batches its drawing and runs effects after the next frame; the tests read the page the moment after a click. So in the tests a change is drawn, and its effects run, before the next line.
options.debounceRendering = (callback) => { callback(); };
options.requestAnimationFrame = (callback) => { callback(); };

// Preact's own checks (`preact/debug`, imported above; the browser's bundle has none) throw for a plain mistake and only *log* for
// the quieter ones: a key used twice, a button inside a button, a hook given NaN, an update to a part that is gone. A log is easy to
// miss in a long run, so here each one fails the test that caused it.
const PREACT_LOGS = /^(Improper nesting|Following component has two or more children|Invalid argument passed to hook|Calling "this\.|Can't call "this\.|Expected a DOM node of type|getting vnode\.|setting vnode\.)/;
const preactLogged: string[] = [];
for (const level of ['warn', 'error'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]): void => {
    if (typeof args[0] === 'string' && PREACT_LOGS.test(args[0])) preactLogged.push(args[0].split('\n')[0]!);
    original(...args);
  };
}
afterEach(() => {
  const found = preactLogged.splice(0);
  if (found.length > 0) throw new Error(`Preact's checks logged: ${found.join(' | ')}`);
});

// No message's row may be left showing something old (stale-rows.ts).
afterEach(() => {
  const found = staleParts.splice(0);
  if (found.length > 0) throw new Error(`A row left as it was shows something old: ${found[0]}`);
});

// Nothing one test leaves behind may reach the next, so that the tests pass in any order.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear(); localStorage.setItem('gom-language', 'vi');
  sessionStorage.clear();
});

// The pages' words: these tests read the Vietnamese ones (jsdom's browser says English).
localStorage.setItem('gom-language', 'vi');

// jsdom has no matchMedia. Tests that care about the system colour scheme set `matches` themselves.
if (typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined,
    removeListener: () => undefined, dispatchEvent: () => false,
  });
}

// Every page the server sends carries its limits (Pages.Limits). Written out here, not read from the code, so a changed value
// shows up as a failing test.
document.body.dataset['limits'] = JSON.stringify({
  messageChars: 4000, attachments: 10, imageBytes: 10 * 1024 * 1024, fileBytes: 25 * 1024 * 1024, videoBytes: 45 * 1024 * 1024, posterBytes: 1024 * 1024, animatedBytes: 8 * 1024 * 1024, imagePixels: 60_000_000, animatedFrames: 1000, animatedPixels: 150_000_000, imageEdge: 1600, thumbEdge: 400, imageQuality: 80, thumbQuality: 70, pins: 3, roomPeople: 6, nameChars: 60,
  passwordMin: 15, passwordMinTwoStep: 10, passwordMax: 128, gomIdMin: 3, gomIdMax: 20, searchChars: 100, searchResults: 30, quoteChars: 100, listPreviewChars: 200, noteChars: 200, aboutChars: 200, aboutLines: 5, coverWidth: 1600, coverHeight: 600,
  inviteDays: 30, inviteUses: 100, inviteDefaultDays: 7, inviteDefaultUses: 10, pageVersion: 1, termsVersion: '2026-12-24', minApp: '0.0.0', encryption: false, keyRefreshDays: 7, devicesPerPerson: 5,
  reportNoteChars: 500, reportBefore: 5, reportKeepDays: 180, contactChars: 2000, contactReplyChars: 200, contactKeepDays: 180,
  pendingHours: 24, sessionDays: 30, keepEndedDays: 30, deviceDays: 400, signInCountDays: 365,
  disappearChoices: [900, 1800, 3600, 10800, 21600, 43200, 86400, 604800], stickerPackChars: 40, stickerPacksPerPerson: 10, stickersPerPack: 100, stickerBytes: 1048576, signInTries: 30,
});
