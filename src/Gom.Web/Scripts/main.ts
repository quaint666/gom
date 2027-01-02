import { watchFields } from './fields.js';
import { fromAddress, reloadOnNewLink } from './linksecret.js';
import { inFront } from './ui.js';
import { createApi, REQUEST_TIMEOUT_MS } from './api.js';
import { mountAdd } from './pages/add.js';
import { mountNewGroup } from './pages/newgroup.js';
import { mountFriends } from './pages/friends.js';
import { mountChat, type ChatDeps } from './pages/chat.js';
import { createInstaller } from './install.js';
import { createLive } from './chat/live.js';
import { limits } from './limits.js';
import { mountJoin } from './pages/join.js';
import { mountWelcome } from './pages/welcome.js';
import { mountReset } from './pages/reset.js';
import { helpDevice, mountHelp } from './pages/help.js';
import { linuxAppPage } from './pkgsite.js';
import { mountWhatsNew } from './pages/whatsnew.js';
import { mountSettings } from './pages/settings.js';
import { forgetKeys, gateChats, type Encryption } from './keys-gate.js';
import { say } from './say.js';
import { createKeyStore } from './keys/store.js';
import { takesCallsHere } from './calls/here.js';
import { appPort, createAppPusher, type AppPusher } from './app.js';
import { openUnlessTooOld, showUpdateScreen } from './appupdate.js';
import { isBundled, openBundled } from './bundled.js';
import { createDesktop, desktopPort } from './desktop.js';
import { createCalls, type Calls, type PeerLike } from './calls/call.js';
import type { FloatingWindows } from './calls/float.js';
import { mixSound } from './calls/mix.js';
import { createRing } from './calls/ring.js';
import { createRooms, type Rooms } from './rooms/room.js';
import { meter } from './rooms/talking.js';
import { screenTurner } from './calls/turn.js';
import { screenAwake } from './calls/awake.js';
import { createPusher, type Pusher } from './push.js';
import { attachPull, canPullList } from './pull.js';
import { mountSignIn } from './pages/signin.js';
import { mountSignUp } from './pages/signup.js';
import { language, pageTitle, rememberLanguage } from './say.js';
import { BLACK_STORAGE_KEY, PALETTE_STORAGE_KEY, applyBlack, applyPalette, applyScheme, isPalette, isPattern, rememberPattern, storedBlack, storedPalette, storedScheme, syncThemeColor } from './theme.js';
import { foldMotion } from './motion.js';
import { showUpdateBar, versionOf, watchForUpdate, shownOnce } from './update.js';
import { recordVoice } from './voice.js';
import { createShell, viewOf, type Shell } from './shell.js';
import { watchOverlays } from './overlay.js';
import { draftStore, outboxStore, watchForget } from './typed.js';
import { listenForTaps } from './taps.js';

const root = document.getElementById('app');
// Back (the browser's, a phone's, Android's) closes an open dialog or menu before it leaves the page.
watchOverlays();
// A request to join that is still waiting is sent home, where the chat page shows its waiting screen.
// The person's language, when it is not this page's, is remembered and the page loaded again in it.
const api = createApi(undefined, undefined, {
  onPending: () => { if (location.pathname !== '/') location.assign('/'); },
  onLanguage: (chosen) => { rememberLanguage(chosen); location.reload(); },
  // The person's colour, when this device had another: drawn at once, and remembered for the next page.
  onPalette: (chosen) => { if (isPalette(chosen) && chosen !== storedPalette()) applyPalette(chosen); },
  // The background is read by the chat page as it draws, which comes after this answer.
  onPattern: (chosen) => { if (isPattern(chosen)) rememberPattern(chosen); },
  // The server has moved past this page's code: reload, at once if that loses nothing (the watcher, set up below, decides).
  onTooOld: () => updates.tooOld(),
  // Signed out from another device by the person: this browser's keys go (ACC-31).
  onEndedByYou: async (user) => { if (encryption !== undefined) await forgetKeys(encryption, user); },
  // Asked once, over whatever page this is (TRM-2); not over the two pages it sends people to read.
  onTerms: () => { if (!['terms', 'deleteaccount', 'privacy'].includes(document.body.dataset['page'] ?? '')) void legal().then((l) => l.showTermsGate(api, () => location.assign('/sign-in'))); },
});
syncThemeColor();
document.documentElement.lang = language;
document.title = pageTitle(document.body.dataset['page'] ?? '');
// The browser offers to install the app once, early: listen on every page so the settings page can use it.
const installer = createInstaller(window);
/** Chats, Contacts and Settings are one page (shell.ts): an address that is one of them, or a chat, opens inside it; any other is a page. */
let shell: Shell | undefined;
const go = (path: string): void => { if (shell?.open(path) !== true) location.assign(path); };
// /join/#<token> and /reset/#<token>; /add/<gomId>
const token = fromAddress(location);
reloadOnNewLink(document.body.dataset['page'] ?? '', window, () => location.reload());

// Another tab changed the colour scheme: follow it.
addEventListener('storage', (e) => {
  if (e.key === 'color-scheme') applyScheme(storedScheme());
  if (e.key === PALETTE_STORAGE_KEY) applyPalette(storedPalette());
  if (e.key === BLACK_STORAGE_KEY) applyBlack(storedBlack());
});

// A new version deployed while this page is open: move to it when that loses nothing, otherwise say so (see watchForUpdate).
const updateBar = document.createElement('div');
document.body.append(updateBar);
const ownScript = new URL(import.meta.url).pathname;
/** True while a reload would lose something on this page; the chat page hands over its own question (holdReload). */
let pageBusy = (): boolean => false;
/** What a pull of the list does; the chat page hands it over (pullFetch). */
let fetchList = async (): Promise<void> => undefined;
/** True while a new recovery key is on screen: a reload would replace it. */
let keyShown = false;
const fieldInUse = watchFields(document);
const RELOADED_AT = 'gom-reloaded-at';
// The pages the Linux app carries do not change with a deploy: nothing to watch for, and "too old" means the app is (PLT-44, PLT-45).
let tooOldShown = false;
const appTooOld = (): void => {
  if (tooOldShown) return;
  tooOldShown = true;
  showUpdateScreen({
    api, appPackage: '', go: (path) => location.assign(path), forgetKeys: async (user) => { if (encryption !== undefined) await forgetKeys(encryption, user); },
    linux: { source: document.body.dataset['source'] ?? '', forgetEveryKey: async () => { await keyStore?.wipeOthers(''); } },
  });
};
const updates = isBundled() ? { newer: async () => false, heard: () => undefined, tooOld: appTooOld } : watchForUpdate({
  probe: async () => {
    try {
      const response = await fetch(ownScript, { method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      return { status: response.status, etag: response.headers.get('etag') };
    } catch { return null; }
  },
  now: () => Date.now(),
  every: (fn, ms) => { window.setInterval(fn, ms); },
  onShown: (fn) => { document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') fn(); }); },
  onHidden: (fn) => { document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') fn(); }); },
  visible: () => document.visibilityState === 'visible',
  busy: () => keyShown || shownOnce() || pageBusy() || fieldInUse(),
  announce: (must) => showUpdateBar(updateBar, () => location.reload(), must),
  reload: () => location.reload(),
  reloadedAt: {
    get: () => { try { const at = Number(sessionStorage.getItem(RELOADED_AT)); return at > 0 ? at : null; } catch { return null; } },
    set: (at) => { try { sessionStorage.setItem(RELOADED_AT, String(at)); } catch { /* then a loop is stopped only by the page loading the new version */ } },
  },
  own: versionOf(ownScript),
});

/** "Tải lại Gom": the service worker drops every file it keeps and fetches them again, then the page reloads. Without one, it just reloads. */
async function reloadFresh(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      await (await navigator.serviceWorker.getRegistration())?.update();
      const worker = navigator.serviceWorker.controller;
      if (worker !== null) {
        await new Promise<void>((done) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => done();
          worker.postMessage('refresh', [channel.port2]);
          window.setTimeout(done, 5000);
        });
      }
    }
  } catch { /* reload anyway */ }
  location.reload();
}

/**
 * Inside the Android app, notifications are the app's (FCM); in a browser, the browser's. The app's registration is sent to the
 * server whenever it is new to this tab, so an id FCM changed while the app was closed is put right the next time it opens.
 */
const port = appPort();
/** Inside the desktop app: it announces messages the page hears of, as it has no push service (`desktop.ts`). */
const desktopHere = desktopPort();
const desktop = desktopHere === undefined ? undefined : createDesktop(desktopHere);
let appPusher: AppPusher | undefined;
const pusher: Pusher = desktop !== undefined ? desktop.pusher : port === undefined ? createPusher() : (() => {
  const l = limits();
  const app = createAppPusher(port, window, Math.max(l.imageBytes, l.animatedBytes));
  app.onRegistration((sub) => void (async () => {
    const KEY = 'gom.appRegistration';
    if (!('app' in sub)) return;
    const state = await api.pushState();
    if (!state.ok) return;
    // Sent already, and the server has it for this sign-in: after a new one it has not.
    try { if (state.data.subscribed && sessionStorage.getItem(KEY) === sub.app) return; } catch { /* not remembered: sent again */ }
    const result = await api.setPush(sub, state.data.level);
    if (result.ok) try { sessionStorage.setItem(KEY, sub.app); } catch { /* sent again next time */ }
  })());
  appPusher = app;
  return app;
})();
/**
 * The video converter, fetched the first time a video is picked: its address is on the page (`data-video-script`, the server's
 * fingerprinted name), so a new version is a new name. Typed from the module itself; nothing of it is bundled here.
 */
const converter = async () => await import(document.body.dataset['videoScript']!) as typeof import('./video.js');
const prepareVideo: ChatDeps['prepareVideo'] = async (file, onProgress, maxBytes) => (await converter()).prepareVideo(file, onProgress, maxBytes);
const asSent: ChatDeps['asSent'] = async (file) => (await converter()).asSent(file, limits());

/** The screens few people open (reporting, the owner's reports): their own file, fetched the first time one is asked for. */
const legal = async (): Promise<typeof import('./legal/index.js')> => await import(document.body.dataset['legalScript']!) as typeof import('./legal/index.js');

/** The browser's floating windows (Document Picture-in-Picture), where it has them. */
function floatingWindows(): { floating?: FloatingWindows } {
  const pip = (window as unknown as { documentPictureInPicture?: { requestWindow(options: { width: number; height: number }): Promise<Window> } }).documentPictureInPicture;
  if (pip === undefined) return {};
  return {
    floating: {
      open: (width, height) => pip.requestWindow({ width, height }),
      // Chrome calls this on a switch to another tab while the page uses the microphone, once the person allows it.
      auto: (open) => {
        try { navigator.mediaSession.setActionHandler('enterpictureinpicture' as MediaSessionAction, open); } catch { /* not known here */ }
      },
    },
  };
}

/**
 * Voice calls, in a browser that has WebRTC and a microphone API (docs/voice-calls.md, 2b). Only the chat page takes calls: it tells
 * the server so on its socket. In the Android app the app makes and takes them natively, and the page's buttons only ask it to.
 */
/** A browser (not the app, which calls natively) with WebRTC and a microphone API: it can make and take calls. */
const browserCanCall = port === undefined && typeof RTCPeerConnection === 'function' && navigator.mediaDevices?.getUserMedia !== undefined;
const SHELL_PAGES = ['home', 'friends', 'settings'];
const webCalls: Calls | undefined = browserCanCall && SHELL_PAGES.includes(document.body.dataset['page'] ?? '') ? (() => {
    const host = document.createElement('div');
    host.className = 'call-host';
    document.body.append(host);
    const sound = document.createElement('audio');
    sound.autoplay = true;
    host.after(sound);
    const ownTitle = document.title;
    const askBeforeLeaving = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    const made = createCalls({
      api, host,
      peer: (config) => new RTCPeerConnection(config) as unknown as PeerLike,
      mic: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      camera: (facing) => navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } }),
      cameraCount: async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length,
      ...floatingWindows(),
      ...(navigator.mediaDevices.getDisplayMedia === undefined ? {} : { display: ((show) => (desktop === undefined ? show : desktop.display(show, navigator.mediaDevices)))((options: DisplayMediaStreamOptions) => navigator.mediaDevices.getDisplayMedia(options)) }),
      restrictsOwnAudio: () => (navigator.mediaDevices.getSupportedConstraints() as { restrictOwnAudio?: boolean }).restrictOwnAudio === true,
      mix: mixSound,
      picture: (track) => new MediaStream([track]),
      play: (stream) => { sound.srcObject = stream; if (stream !== null) void sound.play().catch(() => undefined); },
      ring: createRing(),
      title: (text) => { document.title = text ?? ownTitle; },
      guardLeaving: (on) => { if (on) addEventListener('beforeunload', askBeforeLeaving); else removeEventListener('beforeunload', askBeforeLeaving); },
      phone: () => matchMedia('(pointer: coarse)').matches,
      ...((turn) => (turn === undefined ? {} : { turn }))(screenTurner()),
      ...((awake) => (awake === undefined ? {} : { awake }))(screenAwake()),
      sideways: () => matchMedia('(pointer: coarse) and (orientation: landscape)').matches,
      takesCalls: () => takesCallsHere(matchMedia('(pointer: coarse)').matches),
      now: () => performance.now(),
      timer: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
      newId: () => crypto.randomUUID(),
    });
    addEventListener('pagehide', () => made.leaving());
    document.addEventListener('visibilitychange', () => made.hidden(document.visibilityState === 'hidden'));
    matchMedia('(orientation: landscape)').addEventListener('change', () => made.turned());
    return made;
  })() : undefined;
const calls: Calls | undefined = webCalls ?? appPusher?.calls;
/** Audio rooms, where calls are the page's own. Drawn under the call's screen: a call takes you out of the room (THR-19). */
const rooms: Rooms | undefined = webCalls === undefined ? undefined : (() => {
  const host = document.createElement('div');
  host.className = 'room-host';
  document.querySelector('.call-host')!.before(host);
  const askBeforeLeaving = (e: BeforeUnloadEvent) => { e.preventDefault(); };
  const made = createRooms({
    api, host,
    peer: (config) => new RTCPeerConnection(config) as unknown as PeerLike,
    mic: () => navigator.mediaDevices.getUserMedia({ audio: true }),
    player: () => {
      const sound = document.createElement('audio');
      sound.autoplay = true;
      return { play: (stream) => {
        sound.srcObject = stream;
        if (stream === null) sound.remove();
        else { host.after(sound); void sound.play().catch(() => undefined); }
      } };
    },
    meter,
    ...(navigator.mediaDevices.getDisplayMedia === undefined ? {} : { display: ((show) => (desktop === undefined ? show : desktop.display(show, navigator.mediaDevices)))((options: DisplayMediaStreamOptions) => navigator.mediaDevices.getDisplayMedia(options)) }),
    restrictsOwnAudio: () => (navigator.mediaDevices.getSupportedConstraints() as { restrictOwnAudio?: boolean }).restrictOwnAudio === true,
    mix: mixSound,
    picture: (track) => new MediaStream([track]),
    inCall: () => webCalls.busy(),
    guardLeaving: (on) => { if (on) addEventListener('beforeunload', askBeforeLeaving); else removeEventListener('beforeunload', askBeforeLeaving); },
    phone: () => matchMedia('(pointer: coarse)').matches,
    ...((turn) => (turn === undefined ? {} : { turn }))(screenTurner()),
    ...((awake) => (awake === undefined ? {} : { awake }))(screenAwake()),
    sideways: () => matchMedia('(pointer: coarse) and (orientation: landscape)').matches,
    timer: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
  });
  addEventListener('pagehide', () => made.leaving());
  matchMedia('(orientation: landscape)').addEventListener('change', () => made.turned());
  return made;
})();
// Inside the desktop app: it alerts for a call that rings and has Mute and Hang up in its tray, so it is told how the call stands and
// can ask for the page's own actions (`desktop.ts`).
if (desktop !== undefined && webCalls !== undefined) {
  webCalls.onState?.((state) => desktop.call(state));
  desktop.onCallAction((action) => { ({ answer: webCalls.answer, decline: webCalls.decline, mute: webCalls.mute, hangup: webCalls.hangUp })[action]?.(); });
}

/** The chat page's socket: what this page can do, and its code number where it came from the server (PLT-44). */
function socketAddress(): string {
  const asked = [...(isBundled() ? [] : [`page=${limits().pageVersion}`]), ...(webCalls === undefined ? [] : ['calls=3'])];
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws${asked.length === 0 ? '' : `?${asked.join('&')}`}`;
}

const chatDeps = (): ChatDeps => ({
  clearNotifications: (conversation, read) => pusher.clear(conversation, read),
  pusher,
  ...(desktop === undefined ? {} : { desktop, showChat: (path: string) => shell?.open(path) === true }),
  ...(appPusher === undefined ? {} : (({ viewing }) => ({ viewing }))(appPusher)),
  ...(appPusher === undefined ? {} : (({ onKeyboardImage, shares }) => ({ keyboardImages: onKeyboardImage, shares }))(appPusher)),
  prepareVideo,
  asSent,
  report: (target) => void legal().then((l) => l.openReport(api, target)),
  // Voice messages, where this browser (or the app's web view) can record.
  ...(typeof MediaRecorder === 'function' && navigator.mediaDevices?.getUserMedia !== undefined ? { recordVoice } : {}),
  ...(calls === undefined ? {} : { calls }),
  ...(rooms === undefined ? {} : { rooms }),
  live: (handlers) => createLive(socketAddress(),
    { ...handlers, version: (v) => updates.heard(v), tooOld: () => { handlers.tooOld?.(); updates.tooOld(); } }),
  nav: { path: () => location.pathname, push: (path) => history.pushState(null, '', path), replace: (path) => history.replaceState(null, '', path), back: () => history.back(), onPop: (callback) => addEventListener('popstate', callback) },
  now: () => new Date(),
  newId: () => crypto.randomUUID(),
  coarsePointer: () => matchMedia('(pointer: coarse)').matches,
  visible: () => inFront(appPusher !== undefined),
  timer: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
  outbox: outboxStore,
  drafts: draftStore,
  holdReload: (busy) => { pageBusy = busy; },
  pullFetch: (fetch) => { fetchList = fetch; },
});

watchForget();

/** Encryption's keys, only where it is switched on: keys.js is at the address on the page, as the video converter's is. */
/** Made only where encryption is on: a browser without IndexedDB must not fail here with it off. */
const keyStore = limits().encryption ? createKeyStore() : undefined;
const encryption: Encryption | undefined = keyStore !== undefined ? {
  store: keyStore,
  load: async () => await import(document.body.dataset['keysScript']!) as typeof import('./keys/index.js'),
  replace: async (userId) => (await import(document.body.dataset['e2eScript']!) as typeof import('./e2e/page.js')).beginReplace({ api, store: keyStore }, userId),
  loadLink: async () => await import(document.body.dataset['linkScript']!) as typeof import('./link/index.js'),
  inApp: port !== undefined,
  canScan: () => appPusher === undefined || appPusher.scans(),
  showing: (on) => { keyShown = on; },
  open: () => location.assign('/'),
} : undefined;

/** Chats, with encrypted chats opened and sealed where encryption is on (e2e.js). */
async function mountChats(into: HTMLElement, keysMissing?: () => void): Promise<void> {
  const deps: ChatDeps = { ...chatDeps(), ...(keysMissing === undefined ? {} : { keysMissing }) };
  if (keyStore === undefined) { mountChat(into, api, go, deps); return; }
  let news: (conversation: string, what: 'changed' | 'given', name?: string) => void = () => undefined;
  let encrypted;
  try {
    const e2e = await import(document.body.dataset['e2eScript']!) as typeof import('./e2e/page.js');
    encrypted = await e2e.open(api, keyStore, { unreadable: say.chat.cannotOpen, changed: (conversation) => news(conversation, 'changed'), given: (conversation, name) => news(conversation, 'given', name), locked: keysMissing !== undefined, words: { safety: say.safety, keyChanged: say.chat.keyChanged, cancel: say.common.cancel } });
  } catch {
    // The file did not come: Chats still opens, and the server takes nothing readable into a one-to-one chat or a group.
    mountChat(into, api, go, { ...deps, encrypted: true });
    return;
  }
  const { api: used, live, files } = encrypted;
  mountChat(into, used, go, {
    ...deps, encrypted: true, files, live: (handlers) => deps.live(live(handlers)), keyNews: (heard) => { news = heard; }, ...(encrypted.safety === undefined ? {} : { safety: encrypted.safety }),
    ...(encrypted.groups === undefined ? {} : { sealedChats: encrypted.groups }),
    report: (target) => void legal().then((l) => l.openReport(used, target)),
  });
}

const mountHome = (el: HTMLElement): void => {
  // Chats wait for this file (mountChats): fetched now, while the keys are being checked. A failure is met there.
  if (encryption !== undefined) void import(document.body.dataset['e2eScript']!).catch(() => undefined);
  gateChats(el, encryption, api, go, (into, keysMissing) => void mountChats(into, keysMissing));
  // Pull the list down on a phone to fetch it again (PLT-24). Only the chat page's own question decides (not a focused field: the search box
  // being filled in is no reason to refuse a pull the person asked for).
  const pullHost = document.createElement('div');
  document.body.append(pullHost);
  attachPull({
    area: el, host: pullHost,
    canStart: (target) => canPullList(target, el, (e) => getComputedStyle(e).display !== 'none'),
    busy: () => keyShown || shownOnce() || pageBusy(),
    newer: () => updates.newer(),
    refresh: () => fetchList(),
    reload: () => location.reload(),
    later: (fn, ms) => { window.setTimeout(fn, ms); },
  });
};
const mountSettingsHere = (el: HTMLElement): void => {
  mountSettings(el, api, go, installer, pusher, { path: () => location.pathname, push: (path) => history.pushState(null, '', path), replace: (path) => history.replaceState(null, '', path), onPop: (callback) => addEventListener('popstate', callback) }, { version: document.body.dataset['version'] || null, appVersion: () => appPusher?.appVersion() ?? desktop?.appVersion() ?? null, source: document.body.dataset['source'] ?? '', ...(desktop !== undefined && document.body.dataset['source'] ? { releases: linuxAppPage(document.body.dataset['source']) } : {}), reload: () => { void reloadFresh(); } }, browserCanCall, desktop, encryption, (el2, changed) => void legal().then((l) => l.mountReports(el2, api, changed)));
};

/** Draws this page. */
const open = (): void => {
  if (root && SHELL_PAGES.includes(document.body.dataset['page'] ?? '')) {
    shell = createShell({
      root, start: viewOf(location.pathname), title: pageTitle,
      mount: { chats: mountHome, contacts: (el) => mountFriends(el, api, go, location.origin), settings: mountSettingsHere },
    });
  } else if (root) {
    switch (document.body.dataset['page']) {
      case 'signin':
        mountSignIn(root, api, (path) => location.replace(path), new URLSearchParams(location.search).get('next'));   // signed in, the sign-in page is not an entry to go back to
        // A device signed out from elsewhere lands here without having asked anything: it asks now, to hear whether to wipe its keys.
        if (encryption !== undefined) void api.me();
        break;
      case 'join': mountJoin(root, api, go, token); break;
      case 'welcome': mountWelcome(root, api, go, new URLSearchParams(location.search).get('group'), document.body.dataset['source'] ?? '', desktopHere === undefined && helpDevice(port !== undefined) === 'linux'); break;
      case 'signup': mountSignUp(root, api, go); break;
      case 'reset': mountReset(root, api, go, token); break;
      case 'add': mountAdd(root, api, go, token); break;
      case 'newgroup': mountNewGroup(root, api, go, new URLSearchParams(location.search).get('with')); break;
      case 'privacy': void legal().then((l) => l.mountPrivacy(root, document.body.dataset['operator'] ?? '', api, document.body.dataset['source'] ?? '', { proxy: document.body.dataset['proxy'] ?? '', backupDays: document.body.dataset['backupDays'] ?? '' })); break;
      case 'terms': void legal().then((l) => l.mountTerms(root, document.body.dataset['operator'] ?? '')); break;
      case 'deleteaccount': void legal().then((l) => l.mountDeleteAccount(root)); break;
      case 'help': mountHelp(root, helpDevice(port !== undefined), document.body.dataset['source'] ?? ''); break;
      case 'whatsnew': mountWhatsNew(root); break;
    }
  }
};
foldMotion(document);
// The Linux app's own page does first what the server does for one it sends (PLT-46).
if (isBundled()) {
  const page = document.body.dataset['page'] ?? '';
  void openBundled(api, page, SHELL_PAGES.includes(page), open, (path) => location.replace(path));
}
// Inside an Android app too old for this server, the update screen is shown instead (PLT-39).
else openUnlessTooOld(appPusher, limits().minApp, open, {
  api, appPackage: document.body.dataset['appPackage'] ?? '', go: (path) => location.assign(path),
  forgetKeys: async (user) => { if (encryption !== undefined) await forgetKeys(encryption, user); },
});

// The app can be added to a home screen, and shows a "no connection" page instead of the browser's own. Browsers only allow this on https and on localhost.
// Not inside the Linux app, which answers its page's requests itself and lets no worker run (PLT-44).
if (!isBundled() && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  listenForTaps(navigator.serviceWorker, (path) => shell?.open(path) === true);
}
