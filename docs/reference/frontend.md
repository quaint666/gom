# Frontend reference

The pages: TypeScript with Preact (hooks, and signals for state shared across a page), bundled by esbuild, no framework
router and no CSS framework. Source is `src/Gom.Web/Scripts/` and `src/Gom.Web/Styles/`. The same pages run in browsers and,
carried inside the app, in the Linux app. The Android app draws its own screens over the same API (`docs/android.md`).

## Build

`npm run build` (`build.mjs`) joins `Styles/*.css` in name order into one stylesheet, bundles the scripts into
the `js` folder of `wwwroot`, writes the words a client without a page needs, and makes fingerprinted copies listed in
`assets.json`. `--release` minifies the stylesheet; `--watch` rebuilds on change.

| Bundle | Loaded |
|---|---|
| `main.js` | every page; the build fails above a compressed size limit set in `build.mjs` |
| `e2e.js` | encrypted chats (the MLS library), only where encryption is on |
| `keys.js` | key setup and recovery |
| `link.js` | showing or scanning a linking code |
| `video.js`, `video-worker.js`, `heic-worker.js` | only when a video or a HEIC is picked |
| `legal.js` | reporting and the legal screens |
| `notice.js` | by the service worker, to open an encrypted notification |

The large libraries are thus downloaded only by those who use them.

## A page

The server renders one HTML shell per route with `data-page` (which page), `data-limits` (every limit the server holds, so a
page never types a number the server decides), the fingerprinted script addresses, and the page version. `Scripts/main.ts`
reads `data-page` and mounts that page. Chats, Contacts and Settings are one page (`shell.ts`): three views side by side,
so changing place loads nothing and the socket, lists and half-written messages stay, while the address still changes.

## Talking to the server

`api.ts` is the only place requests are made. `createApi` returns a typed method per address; each answers
`{ ok: true, data }` or `{ ok: false, status, error }` and never throws. It adds the version headers, gives every request a
time limit, refuses to send anything shaped like a recovery key, and turns some errors into hooks (pending approval, too
old, signed out elsewhere, terms to accept). Uploads use `XMLHttpRequest` for progress.

`chat/live.ts` owns the socket: connect, wait, reconnect with growing delays, give up on 4401 and 4426, and hand frames to
the page. The page keeps the last `seq` of each conversation and asks `sync` after every connect.

## The live connection

`createLive` (`chat/live.ts`) is a small state machine:

```mermaid
stateDiagram-v2
    [*] --> Connecting
    Connecting --> Ready: ready frame
    Ready --> Waiting: closed or silent for 60 s
    Connecting --> Waiting: closed
    Waiting --> Connecting: backoff 1 s doubling to 30 s, with jitter
    Ready --> Displaced: 1008 while the page is hidden
    Displaced --> Connecting: after some minutes
    Ready --> Stopped: 4401, 4426, or 1008 while in view
    Stopped --> [*]
```

Coming back to the page or the network reconnects at once if nothing has arrived for a while. A frame it does not know, or
one with a missing field, is ignored.

## Chat state

`chat/store.ts` holds what is shared between parts of the chat page as signals; `chat/model.ts` applies stream events to a
thread's messages, ignoring what is older than what it has. Each feature of the chat page is its own `createX(page)` module
in `chat/` with its state private.

**Outbox** (`chat/outbox.ts`): a message is written to local storage before it is sent, shown at once, sent one at a time
per conversation with the same `clientId` until answered, and kept across a reload. A bad network is waited out; a server
that keeps failing is given up on after a few tries and the message marked failed.

## The chat page

`pages/chat.tsx` (`mountChat`) owns the list, the open conversation and the applying of events; each feature is a module it
creates with `createX(page)`: composer, outbox, messages, reactions, gestures, tray, voice bar, viewer, search, forward,
mentions, typing, threads, rooms, safety, receipts, notices and the list's parts. Its main paths:

```mermaid
flowchart LR
    list["GET conversations"] --> rows["the list"]
    open["open a chat"] --> history["GET messages"] --> thread["the thread"]
    socket["socket frame"] --> apply["apply(conversation, event)"] --> thread
    apply --> rows
    gap["reconnect or a gap"] --> sync["sync after last seq"] --> socket
    compose["composer"] --> outbox["outbox"] --> post["POST messages"] --> apply
```

`apply` is idempotent: messages are keyed by `seq`, a change to a message not loaded is dropped unless it belongs inside
what is shown, and events that arrive while history is loading are kept and laid over the answer. A pending message is
matched to its stored one by sender and `clientId`.

## Encryption in the browser

| Folder | Holds |
|---|---|
| `keys/` | identity, recovery key, backup, the key store (IndexedDB) |
| `keys-gate.tsx` | the screens before the chats; a device with whole keys draws the chats first and checks behind them |
| `e2e/` | sealing and opening messages and files, MLS group state, trust and safety numbers, search on the device |
| `link/` | the two directions of QR linking, sealing (HPKE) and stamps (HMAC) |

`e2e/page.ts` wraps `api` and the live handlers, so the chat page works with readable messages and does not know which
chats are encrypted. It seals on the way out (send, edit, react, upload, forward, report) and opens on the way in
(history, events, list previews, pins, media, search, which for an encrypted chat reads history back and matches on the
device). It decides whether a chat is sealed from what this device has seen as well as from the server, so a server cannot
turn an encrypted chat readable by relabelling it. Live events are opened one at a time, so their order holds. What a sender put in a message is treated as untrusted input: only known fields are read
(`e2e/envelope.ts`).

Where encryption is on, the content security policy still allows only Gom's own script. That is the limit of what a web
page can promise: whoever serves the page can change it (`docs/encryption.md`). The Linux app carries its own pages and so
does not depend on that.

## Views and styles

Screens are Preact components; shared ones are in `view/`. Words are never written in components: they come from
`say.ts` and `strings/vi.ts`, `strings/en.ts` (Vietnamese first, each person's choice). Styles are plain CSS in numbered
parts with design tokens in `00-tokens.css`; six colour pairs, light, dark and black. `StyleRulesTests` in the server tests
checks rules of the look, so a style change needs `dotnet test` as well as `npm test`.

## Service worker

`wwwroot/sw.js` keeps static files (network first), shows the "no connection" page when a page cannot be fetched, and shows
notifications. It never touches `/api` or the socket and never stores a page, so no message is kept by it.

## Linux app

`desktop/` is Electron. It shows the server's origin in a window but answers pages and static files **from its own copy**
(intercepted through the DevTools protocol), so only `/api` and the socket reach the server, and encryption is always on in
it. The page talks to the app through a small string protocol (`desktop.ts` and `desktop/src/protocol.ts`) for
notifications, the tray, calls and screen-share sound. A carried page does not move with server deploys; an API change it
cannot take raises `AppReleases.LowestLinuxServed`. See `docs/desktop.md`.

## Tests

`npm test` runs Vitest in jsdom against the page code with a fake server; `npm run test:browser` runs what needs a real
browser. `npm run check` type-checks. The test setup draws Preact synchronously, unlike a browser; a test that counts how
often something is drawn or asked has to draw as a browser does.
