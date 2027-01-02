// Gom's service worker. It shows a "no connection" page when a page cannot be fetched, it keeps the scripts, styles, fonts,
// icons, stickers and backgrounds so the app opens faster, and it shows notifications. It never touches /api or the socket, and never stores a page,
// so nothing of what people wrote is kept here. Pages load fingerprinted copies of the script and the styles (a new version has a
// new name); fonts, icons and the plain names are not fingerprinted. Either way a file is fetched from the network first and the
// stored copy is only the fallback: an update arrives as soon as there is a connection.
// Opens an encrypted message for its notification (`Scripts/e2e/notice.ts`). A worker that could not load it still does everything
// else, and says "Tin nhắn mới".
try { importScripts('/js/notice.js'); } catch { /* not there: nothing is opened */ }
const STATIC = 'gom-static-v1';
const OFFLINE = '/offline.html';
const KEPT = [OFFLINE, '/offline.js', '/css/gom.css', '/icon.svg'];
const isStatic = (url) => /^\/(js|css|fonts|icons|stickers|patterns)\//.test(url.pathname) || ['/icon.svg', '/offline.html', '/offline.js'].includes(url.pathname);
// A connection that hangs (Wi-Fi without internet) never fails, and an app opened from the Home Screen would show its splash
// screen for as long as the browser waits. A page that has not come in this long gets the "no connection" page instead.
const WAIT_MS = 8000;
const KEPT_WAIT_MS = 3000;
// What the server's side says when Gom's server is not there (`offline.js` has the same list).
const AWAY = [502, 503, 504, 530];
const TIMEOUT = 'timeout';
const giveUp = (ms) => new Promise((_, fail) => setTimeout(() => fail(new Error(TIMEOUT)), ms));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A page that fails or is answered "away" at once is asked for once more, quickly, before the "no connection" page shows: a tunnel or
// a proxy that drops one request in a while is then not seen at all. A page that hangs has waited long enough already.
const RETRY_MS = 400;
// Why the "no connection" page was last given, for that page to say in the console (the question "why did it show?" has no other answer).
let lastFallback = '';
async function pageOrOffline(request) {
  let away = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await Promise.race([fetch(request), giveUp(WAIT_MS)]);
      if (!AWAY.includes(response.status)) return response;
      away = response;
      lastFallback = `the server answered ${response.status}`;
    } catch (error) {
      const hung = error instanceof Error && error.message === TIMEOUT;
      lastFallback = hung ? `no answer in ${WAIT_MS / 1000} s` : `the request failed (${error?.name ?? 'error'})`;
      if (hung) break;
    }
    if (attempt === 0) await pause(RETRY_MS);
  }
  return (await caches.match(OFFLINE)) ?? away ?? Response.error();
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC).then((cache) => cache.addAll(KEPT)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== STATIC).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/ws') return;

  // A browser that guesses the next page (Chrome's prefetch, which Cloudflare's Speed Brain asks for) fetches it ahead with `Sec-Purpose:
  // prefetch`, and Cloudflare answers a page it will not prefetch with 503 and `cf-speculation-refused`. That answer must stay what it is:
  // the browser drops a refused prefetch and loads the page itself on the click. Turned into the "no connection" page, it was kept and
  // shown on the click for a second, on any link, until the page tried again.
  if (/prefetch/i.test(request.headers.get('Sec-Purpose') ?? request.headers.get('Purpose') ?? '')) return;
  if (request.mode === 'navigate') {
    // A server that is away may still be answered for: Cloudflare says 530 with the tunnel down and 502 with the app down. That is a
    // page that came in, not a failure, so it is told apart here and gets the same "no connection" page.
    event.respondWith(pageOrOffline(request));
    return;
  }
  if (isStatic(url)) {
    const network = fetch(request).then((response) => {
      // With the server away, Cloudflare answers every file with its own error: not the file, so the stored copy is used.
      if (AWAY.includes(response.status)) throw new TypeError('the server is away');
      if (response.ok) { const copy = response.clone(); void caches.open(STATIC).then((cache) => cache.put(request, copy)); }
      return response;
    });
    // With a stored copy, a hanging network is not waited for long: the "no connection" page needs its styles to show at all.
    event.respondWith(caches.match(request).then((kept) => (kept
      ? Promise.race([network, giveUp(KEPT_WAIT_MS)]).catch(() => kept)
      : network.catch(() => Response.error()))));
  }
});

// "Tải lại Gom" in Settings: drop every kept file and fetch the ones kept from the start again, then answer so the page reloads.
self.addEventListener('message', (event) => {
  if (event.data === 'why') { event.source?.postMessage({ why: lastFallback }); return; }
  if (event.data !== 'refresh') return;
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.map((n) => caches.delete(n))))
    .then(() => caches.open(STATIC)).then((cache) => cache.addAll(KEPT))
    .catch(() => undefined)
    .then(() => event.ports[0]?.postMessage('done')));
});

// A notification. The server encrypts for this browser only, and writes the words (who and where, the kind of message, and its
// words where this device chose them). Every push must show something, or a browser may take the permission away, so a push that
// cannot be read still says "Tin nhắn mới". One conversation keeps one notification: a new one replaces it (tag) and makes a
// sound again (renotify).
const ICON = '/icons/icon-192.png';
// Opening a message takes a while: the pushes of one conversation are shown in the order they came, so that one taken back stays so.
const turns = new Map();
function inTurn(tag, run) {
  const next = (turns.get(tag) ?? Promise.resolve()).catch(() => undefined).then(run);
  turns.set(tag, next);
  return next;
}
// How long the words of an encrypted message are waited for before the notification says "Tin nhắn mới" instead.
const OPEN_WAIT_MS = 5000;
async function opened(asked) {
  if (!self.gomNotice) return null;
  return Promise.race([self.gomNotice(asked), giveUp(OPEN_WAIT_MS)]).catch(() => null);
}
self.addEventListener('push', (event) => {
  let note = {};
  try { note = event.data ? event.data.json() : {}; } catch { note = {}; }
  const conversation = typeof note.c === 'string' ? note.c : '';
  const message = typeof note.m === 'string' && /^[0-9a-f-]{36}$/i.test(note.m) ? note.m : '';
  // A notice about the person's own account says when, in this device's time, and no later notification takes its place.
  const at = typeof note.at === 'string' && !Number.isNaN(Date.parse(note.at)) ? note.at : '';
  const tag = conversation || (at ? `account-${typeof note.n === 'string' ? note.n : at}` : 'gom');
  const title = typeof note.title === 'string' && note.title ? note.title : 'Gom';
  const words = typeof note.body === 'string' && note.body ? note.body : 'Tin nhắn mới';
  const body = at ? `${words}, ${new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : words;
  // Only a conversation id, an owner's page (someone asked to join, or wrote to them) or Contacts (a friend request) is ever made into an address.
  const url = /^[0-9a-f-]{36}$/i.test(conversation) ? `/c/${conversation}` : note.open === 'owner' ? '/settings/owner' : note.open === 'contact' ? '/settings/contact' : note.open === 'friends' ? '/friends' : '/';
  // A message taken back, or a mention added later: kept when the conversation is only read elsewhere (the page closes it on opening).
  const keep = note.keep === true || note.recalled === true ? { keep: true } : {};
  const data = message ? { url, m: message, ...keep } : { url };
  if (note.recalled === true) {
    // A message was taken back. Its notification, if still shown, now says so, without a sound. A newer notification of the
    // conversation stays as it is (shown again, unchanged and silent, since every push must show something); with none, the quiet line.
    event.waitUntil(inTurn(tag, async () => {
      // Taken back in front of you: shown as every push must be, and closed at once.
      if (await lookingAt(conversation)) {
        await self.registration.showNotification(title, { body, tag, renotify: false, silent: true, icon: ICON, data });
        for (const n of await self.registration.getNotifications({ tag })) n.close();
        return;
      }
      const shown = (await self.registration.getNotifications({ tag }))[0];
      if (shown && shown.data?.m !== message) {
        return self.registration.showNotification(shown.title, { body: shown.body, tag, renotify: false, silent: true, icon: ICON, data: shown.data });
      }
      return self.registration.showNotification(title, { body, tag, renotify: false, silent: true, icon: ICON, data });
    }));
    return;
  }
  // This browser has the message: the sender's one check becomes two. The notification does not wait for it, and a failure is let go
  // (the page says it again when it next opens).
  const delivered = /^[0-9a-f-]{36}$/i.test(conversation) && Number.isSafeInteger(note.s)
    ? fetch(`/api/conversations/${conversation}/delivered`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seq: note.s }) }).catch(() => undefined)
    : null;
  // An encrypted message carries no words; where this browser may show them, the server says so.
  const sealed = note.sealed && message && Number.isSafeInteger(note.s) && Number.isSafeInteger(note.sealed.chars) ? note.sealed : null;
  event.waitUntil(inTurn(tag, async () => {
    // The conversation on the screen in front of you needs no notification. Every push must still show something (Safari takes the
    // permission away otherwise), so it is shown without a sound and closed at once.
    const looking = await lookingAt(conversation);
    const words = sealed && !looking
      // A group's also says what stands before the words: who wrote, and whether this person is named.
      ? await opened({ conversation, seq: note.s, message, chars: sealed.chars, sticker: String(sealed.sticker),
        ...(typeof sealed.plain === 'string' ? { plain: sealed.plain } : {}),
        ...(typeof sealed.lead === 'string' && (sealed.named === 'you' || sealed.named === 'all') ? { lead: sealed.lead, named: sealed.named } : {}) }) : null;
    // A quiet one (talk began in a room) makes no sound.
    const quiet = looking || note.quiet === true;
    await self.registration.showNotification(title, { body: words || body, tag, renotify: !quiet, silent: quiet, icon: ICON, data });
    if (looking) for (const n of await self.registration.getNotifications({ tag })) n.close();
    await delivered;
  }));
});

// Whether that conversation is on the screen in front of the person.
async function lookingAt(conversation) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return conversation !== '' && windows.some((w) => w.focused && w.visibilityState === 'visible' && new URL(w.url).pathname === `/c/${conversation}`);
}

// Asks an open window to show the place itself (`Scripts/taps.ts`); false when it cannot, or says nothing for a second.
function shownByPage(client, path) {
  if (!('postMessage' in client)) return Promise.resolve(false);
  return new Promise((done) => {
    const channel = new MessageChannel();
    const finish = (yes) => { clearTimeout(waiting); channel.port1.close(); done(yes); };
    const waiting = setTimeout(() => finish(false), 1000);
    channel.port1.onmessage = (event) => finish(event.data === true);
    client.postMessage({ open: path }, [channel.port2]);
  });
}

// A tap opens its conversation: in a Gom window already open (brought to the front), or a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (open) {
      const shown = await open.focus();
      if (shown.url !== url && !(await shownByPage(shown, new URL(url).pathname)) && 'navigate' in shown) { try { await shown.navigate(url); } catch { /* not controlled yet: stays where it is */ } }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
