import type { CallPeer, Calls } from './calls/call.js';
import type { DeviceSubscription, Pusher } from './push.js';

/**
 * The page's side of the Android app (docs/voice-calls.md, decisions 31 and 43). The app shows Gom in a web view and puts a
 * `gomApp` object on Gom's own pages only (androidx.webkit's web message listener, given Gom's origin); messages both ways are
 * JSON strings, with a protocol version from the start, as the call protocol has. Notifications in the app come by FCM, so the app
 * gets a {@link Pusher} of its own: Settings and the chat page use it exactly as they use the browser's.
 *
 * Protocol 1:
 * - page → app: `{t: 'hello', images}` (the largest picture the server takes, for the keyboard's pictures), `{t: 'enable'}` (ask Android's permission and register with FCM), `{t: 'disable'}`,
 *   `{t: 'clear', c, read?}` (close one conversation's notifications; `read`: because it was read, so a kept one stays), `{t: 'viewing', c}` (the conversation looked at, or '': none), `{t: 'theme', bar, page}` (the colours behind the system bars).
 * - app → page: `{t: 'hello', v, app, push, permission, fid?}`, then `{t: 'enabled', fid}`, `{t: 'denied'}` or `{t: 'failed'}`
 *   for an `enable`, `{t: 'fid', fid}` when FCM gives the app a new installation id, and `{t: 'image', type, data}` (base64) for
 *   a picture or GIF the keyboard put into a text field (Gboard's GIF button; added after protocol 1 shipped, which pages that
 *   do not know it simply ignore).
 * - Calls, added after protocol 1 shipped (docs/voice-calls.md, PR 6): an app that takes calls says `calls: true` in its hello, and
 *   the page's call buttons then send `{t: 'call', c, name, avatar}` (call the friend of this chat). The app makes the call itself,
 *   natively; an app that does not know the message ignores it, and an older app never says `calls`, so the page offers no call. An app
 *   that also says `video: true` takes video: the page offers video calls (`{t: 'call', …, video: true}`) and registers it as such.
 *   One that says `screen: true` shows a screen the other side shares (section 2e), and is registered as such; it shares none.
 * - Share into Gom, added after protocol 1 shipped: another app's "Share" sheet lists Gom, and the app keeps what was shared. The
 *   chat page, once its list is drawn, says `{t: 'share-ready'}`; the app then answers `{t: 'share', text?, files: [{url, name, type}]}`
 *   (each `url` is a path on Gom's own origin that only the app answers, see {@link takeShareFiles}). The page asks which conversation,
 *   and says `{t: 'share-done'}` once it has read the files or the person dismissed it, so the app can delete its copies. An app
 *   that does not know `share-ready`, or a page that never sends it, simply has no sharing.
 */
export const APP_PROTOCOL = 1;

/** The object the app puts on the page: it takes strings, and hands the app's messages to `onmessage`. */
export interface AppPort {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

/** What the app says of itself when the page says hello. */
export interface AppHello {
  v: number;
  /** The app's version, as the Play Store shows it. */
  app: string;
  /** Whether this build can get notifications at all (its Firebase settings were given when it was built). */
  push: boolean;
  /** Android's notification permission for the app, in the browser's words. */
  permission: NotificationPermission;
  /** Its FCM installation id, once it has registered. */
  fid?: string;
  /** Whether this app makes and takes voice calls (it then has the microphone, Android's call system and FCM ringing). */
  calls?: boolean;
  /** Whether its calls take video too. */
  video?: boolean;
  /** Whether its calls show a screen the other side shares. */
  screen?: boolean;
  /** Whether it gives Gom's pages the camera, to scan a device's linking code. */
  scan?: boolean;
}

/** The app's object, when this page runs inside it. */
export const appPort = (w: Window = window): AppPort | undefined => {
  const port = (w as Window & { gomApp?: unknown }).gomApp;
  return typeof port === 'object' && port !== null && typeof (port as AppPort).postMessage === 'function' ? port as AppPort : undefined;
};

type FromApp = { t: 'hello' } & AppHello | { t: 'enabled'; fid: string } | { t: 'denied' } | { t: 'failed' } | { t: 'fid'; fid: string }
  | { t: 'image'; type: string; data: string } | { t: 'share'; text?: unknown; files?: unknown };

/** What another app shared into Gom: some words and/or files the app holds, each at an address on Gom's origin that only the app answers. */
export interface AppShare { text: string; files: ShareFile[] }
export interface ShareFile { url: string; name: string; type: string }

/** The only addresses the app serves; anything else in a share is dropped, so a share cannot point the page at another place. */
export const SHARE_PATH = '/app-share/';

/** A share as the page takes it: words as text, and only the files whose address is the app's. Null when it holds neither. */
export function shareOf(text: unknown, files: unknown): AppShare | null {
  const words = typeof text === 'string' ? text : '';
  const list: ShareFile[] = [];
  if (Array.isArray(files)) {
    for (const f of files as Array<Record<string, unknown>>) {
      if (typeof f !== 'object' || f === null || typeof f['url'] !== 'string' || !f['url'].startsWith(SHARE_PATH) || f['url'].includes('..')) continue;
      list.push({ url: f['url'], name: typeof f['name'] === 'string' ? f['name'] : '', type: typeof f['type'] === 'string' ? f['type'] : '' });
    }
  }
  return words.trim() === '' && list.length === 0 ? null : { text: words, files: list };
}

/** Reads a share's files from the app (each a `fetch` the app answers); one that cannot be read is counted, not fatal. */
export async function takeShareFiles(share: AppShare, get: (url: string) => Promise<Response> = (url) => fetch(url, { cache: 'no-store', credentials: 'omit' })): Promise<{ files: File[]; failed: number }> {
  const files: File[] = [];
  let failed = 0;
  for (const f of share.files) {
    try {
      const response = await get(f.url);
      if (!response.ok) { failed++; continue; }
      const blob = await response.blob();
      files.push(new File([blob], f.name, { type: f.type || blob.type }));
    } catch { failed++; }
  }
  return { files, failed };
}

/** What a keyboard may hand over: the kinds of picture a message takes. */
export const KEYBOARD_IMAGE_TYPES: Record<string, string> = { 'image/gif': 'gif', 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };

/** A keyboard's picture as a file, as a paste would give it; null for anything else. */
export function keyboardFile(type: unknown, data: unknown): File | null {
  if (typeof type !== 'string' || typeof data !== 'string' || data === '') return null;
  const extension = KEYBOARD_IMAGE_TYPES[type];
  if (extension === undefined) return null;
  try {
    const s = atob(data);
    const bytes = new Uint8Array(new ArrayBuffer(s.length));
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return new File([bytes], `keyboard.${extension}`, { type });
  } catch { return null; }
}

const parse = (data: unknown): FromApp | null => {
  try {
    const m = JSON.parse(typeof data === 'string' ? data : '') as { t?: unknown; fid?: unknown };
    if (typeof m !== 'object' || m === null || typeof m.t !== 'string') return null;
    if ((m.t === 'enabled' || m.t === 'fid') && (typeof m.fid !== 'string' || m.fid === '')) return null;
    return m as FromApp;
  } catch { return null; }
};

/** How long the app gets to answer "enable": Android's permission question waits for the person, so it is long. */
export const ENABLE_WAIT_MS = 120_000;

export interface AppPusher extends Pusher {
  /** Called with the app's registration whenever it may be new: the hello that carries one, and each new id from FCM. */
  onRegistration(callback: (subscription: DeviceSubscription) => void): void;
  /** Called with each picture the keyboard hands over. */
  onKeyboardImage(callback: (file: File) => void): void;
  /** Sharing into Gom: `onShare` gets what another app shared (after `ready`), and `done` lets the app delete its copies. */
  shares: { onShare(callback: (share: AppShare) => void): void; ready(): void; done(): void };
  /** Calls made by the app: the page's call buttons ask it, and offer a call only once the app has said it takes them. */
  calls: Calls;
  /** Called with the app's version each time it says hello, at once when it already has. */
  onHello(callback: (release: string) => void): void;
  /** The app's own version ("1.1.0"), once it has said hello; Settings shows it beside the server's. */
  appVersion(): string | null;
  /** Whether this app gives the page its camera; false for one from before that. */
  scans(): boolean;
  /** Which conversation is on screen and being looked at (none: the list, another page, the window behind), so the app announces no message of it. */
  viewing(conversation: string | null): void;
}

/**
 * The app's notifications behind the browser's interface: subscribing asks the app (Android's permission, then FCM), and the
 * "subscription" is the app's installation id, which the server keeps as the session's app (`PUT /api/push/fcm`).
 */
export function createAppPusher(port: AppPort, w: Window & typeof globalThis = window, imageBytes = 0): AppPusher {
  let hello: AppHello | null = null;
  let fid: string | undefined;
  let waiting: ((m: FromApp) => void) | null = null;
  const registered: Array<(s: DeviceSubscription) => void> = [];
  const images: Array<(f: File) => void> = [];
  const shared: Array<(s: AppShare) => void> = [];
  const greeted: Array<(release: string) => void> = [];
  const device = (id: string): DeviceSubscription => ({ app: id, ...(hello?.video === true ? { video: true } : {}), ...(hello?.screen === true ? { screen: true } : {}) });
  const tell = (id: string): void => { for (const r of registered) r(device(id)); };
  const send = (m: object): void => { try { port.postMessage(JSON.stringify(m)); } catch { /* the app is going away */ } };

  port.onmessage = (event) => {
    const m = parse(event.data);
    if (m === null) return;
    if (m.t === 'hello') {
      hello = m;
      fid = m.fid;
      for (const g of greeted) g(m.app);
      if (fid) tell(fid);
    } else if (m.t === 'fid') {
      fid = m.fid;
      tell(fid);
    } else if (m.t === 'share') {
      const share = shareOf(m.text, m.files);
      if (share !== null) for (const s of shared) s(share);
    } else if (m.t === 'image') {
      const file = keyboardFile(m.type, m.data);
      if (file !== null) for (const i of images) i(file);
    } else if (waiting !== null) {
      const answer = waiting;
      waiting = null;
      answer(m);
    }
  };
  send({ t: 'hello', v: APP_PROTOCOL, images: imageBytes });
  watchTheme(send, w);

  return {
    // Until the app has said hello, it is assumed able: a build with no Firebase settings says so.
    support: () => (hello === null || hello.push ? 'ok' : 'unsupported'),
    permission: () => hello?.permission ?? 'default',
    appVersion: () => hello?.app ?? null,
    onHello(callback) {
      greeted.push(callback);
      if (hello !== null) callback(hello.app);
    },
    scans: () => hello?.scan === true,
    async subscribe() {
      const answer = await new Promise<FromApp | null>((resolve) => {
        waiting = resolve;
        w.setTimeout(() => { if (waiting === resolve) { waiting = null; resolve(null); } }, ENABLE_WAIT_MS);
        send({ t: 'enable' });
      });
      if (answer?.t === 'enabled') {
        fid = answer.fid;
        if (hello) hello = { ...hello, permission: 'granted' };
        return device(answer.fid);
      }
      if (answer?.t === 'denied') {
        if (hello) hello = { ...hello, permission: 'denied' };
        return 'denied';
      }
      return 'failed';
    },
    current: async () => (fid ? device(fid) : null),
    async unsubscribe() { fid = undefined; send({ t: 'disable' }); },
    clear(conversation, read) { send({ t: 'clear', c: conversation, ...(read ? { read: true } : {}) }); },
    viewing(conversation) { send({ t: 'viewing', c: conversation ?? '' }); },
    onRegistration(callback) {
      registered.push(callback);
      if (fid) callback(device(fid));
    },
    onKeyboardImage(callback) { images.push(callback); },
    shares: { onShare(callback) { shared.push(callback); }, ready() { send({ t: 'share-ready' }); }, done() { send({ t: 'share-done' }); } },
    calls: {
      ready: () => hello?.calls === true,
      video: () => hello?.video === true,
      hidden: () => undefined,
      turned: () => undefined,
      async start(conversation: string, peer: CallPeer, video = false) {
        if (hello?.calls === true) send({ t: 'call', c: conversation, name: peer.name, avatar: peer.avatar ?? null, ...(video ? { video: true } : {}) });
      },
      // The app has its own socket during a call and rings by FCM: the page's frames, reloads and closing are not the call's.
      frame: () => undefined,
      resync: () => undefined,
      busy: () => false,
      leaving: () => undefined,
    },
  };
}

/**
 * The app draws Android's status and navigation bars over the page's colours: the top takes the page's main colour (the
 * `theme-color` the browser's bar takes), the bottom the page's background. Sent now and whenever either changes.
 */
function watchTheme(send: (m: object) => void, w: Window & typeof globalThis): void {
  const doc = w.document;
  let last = '';
  const tell = (): void => {
    const bar = doc.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '';
    const page = w.getComputedStyle(doc.body).backgroundColor;
    const now = `${bar}|${page}`;
    if (now === last) return;
    last = now;
    send({ t: 'theme', bar, page });
  };
  tell();
  const watch = new w.MutationObserver(tell);
  watch.observe(doc.head, { subtree: true, attributes: true, attributeFilter: ['content'] });
  watch.observe(doc.documentElement, { attributes: true });
  w.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', tell);
}
