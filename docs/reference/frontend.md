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

### Modules and their rules

| `chat/` module | Owns | Worth knowing |
|---|---|---|
| `composer.tsx` | the field, edit and reply bars, attach menu | Enter sends only on a keyboard, never while a word is being composed (Telex, VNI) |
| `outbox.ts` | messages on their way | 5 tries against a failing server, unlimited for no network or a proxy's 502, 503, 504, 530; one queue per conversation |
| `tray.tsx` | chosen files | 2 uploads at once; video made smaller first; a file whose location cannot be removed is refused |
| `messages.tsx` | rows | a row is redrawn only when one of the values it lists as inputs changes; a new input must be added there (a test catches a stale row) |
| `scroller.ts` | the only code that moves the list | follows the newest only when something called for it, so a fling is left alone |
| `trim.ts` | memory | a thread keeps its newest 300 messages once it passes 400 and the reader is at the end |
| `viewer.tsx` | full-screen pictures | steps through the conversation's media list, loading older pages at the end |
| `receipts.ts` | delivered and read | one `delivered` call per burst, with the highest `seq` |
| `typing.tsx` | "is typing" | sent at most every 3 s, shown for 5 s, off together with read receipts |
| `forward.tsx` | passing on, and share targets | at most 5 conversations; asks before anything leaves an encrypted chat for a readable one |
| `search.tsx` | search in a chat | waits 300 ms; only the newest question fills the list |
| `threads.tsx`, `rooms.tsx` | the side panel of a group | a thread is treated as a conversation with its group's settings and its own numbers |
| `picker.tsx`, `stickerpack.tsx` | emoji and stickers | the sticker panel fetches only the pack shown |
| `offline.ts` | the "no connection" bar | shown only after 1 s down, so a quick reconnect does not flash it |

A message row's state is one of `sending`, `queued`, `failed` (only on this device) or stored. The key of a row is the sender and
`clientId`, so it is the same element before and after the server confirms it. Nothing on this page sets a `style` attribute (the
content security policy forbids it); sizes go through CSS custom properties.

## Calls and audio rooms

`calls/call.tsx` (`createCalls`) is one call at a time; `calls/video.ts` and `calls/screen.ts` own the camera and the screen halves.
`rooms/room.tsx` and `rooms/share.ts` are audio rooms. Both take every browser API as a dependency, so tests run them without WebRTC.

```mermaid
stateDiagram-v2
    [*] --> Outgoing: start
    [*] --> Incoming: incoming frame
    Outgoing --> Connecting: accepted frame
    Incoming --> Connecting: Answer
    Connecting --> Active: connected
    Active --> Active: down: the caller restarts ICE after 2 s, then every 5 s
    Connecting --> Ended: not connected in 30 s
    Active --> Ended: hang up, or down for 60 s
    Incoming --> Ended: decline, answered elsewhere
    Outgoing --> Ended: busy, declined, no answer
    Ended --> [*]: closes after 2.5 s (a problem stays until closed)
```

- **Set-up.** The video slot and the screen slot are in the first offer, empty, so a camera or a shared screen goes on and off
  without a new offer. An offer or answer waits up to 3 s for its addresses. A lost reply to starting a call is retried with the same
  `clientId`; two people calling at once get one call.
- **Mid-call.** Only the caller offers again, so the two never offer at once; a restart's offer with no answer for 15 s is remade.
  Relay logins are renewed 10 minutes before they run out.
- **Sharing.** The server holds whose turn it is; nothing is sent until it agrees. Computer sound is mixed into the voice track
  (`mix.ts`) at a higher bitrate. A phone watches but does not share.
- **Around it.** The browser rings or not by a per-device choice (`here.ts`); the screen is kept awake while there is a picture;
  a computer can float the call (Document Picture-in-Picture).

A room is a mesh: everyone connects to everyone, the newcomer offers, and the server only passes offers and answers on.

```mermaid
sequenceDiagram
    participant N as Newcomer
    participant S as Server
    participant A as Someone inside
    N->>S: POST join
    S-->>N: who is inside, ICE servers
    N->>S: offer for A (relayed only, if either side blocked the other)
    S->>A: signal frame
    A->>S: answer
    S->>N: signal frame
    N-->>A: audio
    loop while inside
        N->>S: alive
    end
```

A connection not up 8 s after its offer, or found down later, is offered again. An offer with a new certificate fingerprint means
that person came in again, and replaces their connection. A shared screen's upload is divided by the number watching.

## Encryption in the browser

The design and its formats are in [`../encryption.md`](../encryption.md); this is where the code is. Nothing here is loaded unless
the server has encryption switched on.

```mermaid
flowchart TB
    page["The chat page<br/>(works with readable messages)"]
    subgraph e2ejs ["e2e.js"]
        wrap["page.ts<br/>wraps the API and live events"]
        session["session.ts<br/>one device's chats: seal, open, catch up"]
        sync["chat.ts, group.ts, restart.ts<br/>MLS steps of a chat's keys"]
        rules["trust.ts, rules.ts, list.ts<br/>whose a device is, what a step may do"]
        mls["mls.ts (ts-mls)"]
        content["envelope.ts, box.ts, blob.ts, reaction.ts"]
        media["pictures.ts, mp4.ts, strip.ts, files.ts"]
        history["handing.ts, handover.ts, former.ts, pins.ts"]
    end
    store[("IndexedDB gom-keys<br/>identity, group state,<br/>content keys, pins")]
    api["api.ts"]

    page --> wrap
    wrap --> session
    wrap --> media
    session --> sync --> mls
    sync --> rules
    session --> content
    session --> history
    session --> store
    session --> api
```

| Module | Holds |
|---|---|
| `keys/` | identity, recovery key, backup, the key store |
| `keys-gate.tsx` | the screens before the chats; a device with whole keys draws the chats first and checks behind them |
| `e2e/page.ts` | what the page sees: seals on send, edit, react, upload, forward and report; opens history, events, previews, pins, media |
| `e2e/session.ts` | one device: key package (renewed weekly), account encryption key, backup of content keys, sender checks |
| `e2e/chat.ts`, `group.ts` | bringing the device to the newest keys of a one-to-one chat or a group |
| `e2e/rules.ts`, `list.ts` | Gom's checks of every commit and offered group; the group's signed member list |
| `e2e/trust.ts`, `pins.ts`, `safety.ts` | pinned account keys, verified marks that follow the person, safety numbers |
| `e2e/opening.ts`, `notice.ts` | opening one message with what is already held, shared with the service worker (no MLS there) |
| `e2e/replace.ts` | replacing keys after a lost device: gather every key, seal again, one request |
| `e2e/search.ts` | searching an encrypted chat by reading history back on the device |
| `link/` | QR linking |

### Bringing a device up to date

`syncChat` and `syncGroup` run one at a time per chat across tabs (`navigator.locks`) and try at most four times when another
device's step wins.

```mermaid
flowchart TB
    start(["seal or open needs keys"]) --> read["Read the chat's keys: steps since<br/>what this device holds, and its people"]
    read --> meet{"Every account key<br/>as pinned?"}
    meet -->|"a verified one changed"| blocked(["blocked: wait for approval"])
    meet -->|"yes, or newly pinned"| apply["Apply each commit, checking it"]
    apply --> inGroup{"Still in the group<br/>and able to follow?"}
    inGroup -->|"no"| come["Join by the welcome, or add itself<br/>by an external commit, or create the group"]
    come --> read
    inGroup -->|"yes"| need{"Devices to remove or add,<br/>list changed, or keys old?"}
    need -->|"yes"| step["Publish a step; keep it only<br/>once the server has taken it"]
    step --> ready(["ready: key number and content key"])
    need -->|"no"| ready
    apply -->|"a check fails"| refused(["refused: nothing kept, nothing sealed"])
```

A group step adds at most 25 devices (`MAX_ADDS`). An answer that did not come judges nothing and is retried; only a check that
fails refuses. A chat that stays refused can be started again (`restart.ts`): a new group whose numbers continue from the old one.

### Opening a message

```mermaid
flowchart LR
    m["sealed message"] --> dev["Sender's device key:<br/>certified under a pinned account key"]
    dev --> key["Content key for its number:<br/>kept, else backup, else handed over,<br/>else catch up"]
    key --> sig["Verify the signature,<br/>derive the message key, decrypt"]
    sig --> rev["Refuse an older revision<br/>than one already seen"]
    rev --> files["Open the file list;<br/>fetch, check and decrypt files on demand"]
```

A key handed over by another member is only a claim: it is kept once it opens something of its number. A message signed by a
device that only the server vouches for is shown marked as unchecked. The page decides that a chat is sealed from what this device
has seen as well as from the server, so relabelling a chat cannot make it send readable words. Live events are opened one at a
time, so their order holds. What a sender put inside a message is untrusted input: only known fields are read, file names are
cleaned, and only listed picture, sound and video types are ever given to the browser.

### Files

The browser does what the server does to readable uploads, before sealing: a still picture is redrawn through a canvas, a moving one
and an MP4 have their metadata removed byte for byte as the server's code does it (shared test vectors), and a video whose location
cannot be removed is not sent. Each blob is AES-256-GCM in 64 KiB chunks under its own key; the keys travel inside the signed
message.

### Linking a second device

```mermaid
sequenceDiagram
    participant H as Device with the keys
    participant S as Server
    participant N as New device
    alt The new device shows the code (GOM LINK 1)
        N->>S: open a link request
        N-->>H: QR: request id and the new device's public key
        H->>S: which device asked
        H->>S: keys sealed to that public key (HPKE), after the person confirms
    else The device with the keys shows it (GOM LINK 2)
        H->>S: open a link request
        H-->>N: QR: request id and a one-time secret
        N->>S: its public key, stamped with the secret
        H->>S: read it, check the stamp
        H->>S: sealed keys, stamped, after the person confirms
    end
    N->>S: take the answer (handed out once)
    N->>N: check it matches the account key and opens the backup
    N->>S: join as a device
```

The server sees neither the secret nor the keys, and a new device keeps nothing that does not match what the account already holds.

## Views and styles

Screens are Preact components; shared ones are in `view/`. Words are never written in components: they come from
`say.ts` and `strings/vi.ts`, `strings/en.ts` (Vietnamese first, each person's choice). Styles are plain CSS in numbered
parts with design tokens in `00-tokens.css`; six colour pairs, light, dark and black. `StyleRulesTests` in the server tests
checks rules of the look, so a style change needs `dotnet test` as well as `npm test`.

## Pages and state

| `data-page` | Code | State |
|---|---|---|
| Chats | `pages/chat.tsx`, `chat/` | its own `held` objects and signals |
| Contacts | `pages/friends.tsx`, `friends/` | one store of signals, actions beside it |
| Settings | `pages/settings.tsx`, `settings/` | one store; the owner's parts are `pages/owner.tsx` with `owner/`, storage is `pages/storage.tsx`, the owner's reports come from `legal.js` |
| Sign-in, sign-up, join, reset, add, welcome, waiting | `pages/` | component state |
| Help, what's new, privacy, terms, delete account | `pages/`, `legal/` | public, no sign-in |

Conventions that hold across pages:

- **One act at a time.** `useBusy` guards with a plain flag, not with what is drawn, so a second tap in the same instant sends
  nothing.
- **A link never changes anything.** Opening `/add/<id>`, an invite or a reset link only reads; the change needs a button.
- **Secrets in links** come after `#`, so they are not sent in the address; the page passes them in a header.
- **Questions** before anything hard to undo use one component (`Question`), with the button named for the act.
- **Destructive owner actions** need a preview, then a typed word, and changing a choice drops the preview.
- **Signing out** asks first if messages are still unsent, then removes drafts, the outbox and this person's keys.

`held` (`view/held.ts`) makes an ordinary object report writes, so a page is redrawn without any part asking; lists are replaced,
never pushed to.

## One shell, three places

`main.ts` builds everything a page needs once (API, live socket factory, push, calls, rooms, app bridges) and mounts the page named
in `data-page`. `shell.ts` holds Chats, Contacts and Settings side by side: Chats is mounted at once (its socket carries calls), the
others when the browser is idle. A tab press or a known path changes what is shown and the address, and loads nothing.

`overlay.ts` makes every open dialog, menu and picker one history entry, so Back closes what is on top before it leaves the page.
No other code needs to know: it watches the DOM.

## Moving to a new version

```mermaid
flowchart TB
    socket["socket 'ready' carries the server's version"] --> found
    head["HEAD of the page's own script:<br/>every 10 min and when shown"] -->|"new ETag or 404"| found["A newer version is there"]
    old["API answers update_required"] --> must["must reload"]
    found --> busy{"Would a reload lose anything?<br/>files, an edit, a filled field, a key on screen"}
    busy -->|"no, and the tab is hidden or just shown"| reload["Reload"]
    busy -->|"otherwise"| bar["Bar: Reload / Later"]
    must --> bar2["Bar with Reload only"]
```

A tab that reloaded by itself in the last five minutes does not do it again.

## Talking to the apps

The same pages run inside the two apps and speak JSON strings with a version number over an object the app puts on Gom's own
pages only.

| Bridge | Object | Page sends | App sends |
|---|---|---|---|
| Android (`app.ts`) | `gomApp` | hello, enable or disable notifications, clear, viewing, theme colours, call, share ready or done | hello with what it can do, FCM id, keyboard picture, a share |
| Linux (`desktop.ts`) | `gomDesktop` | hello, notify, unread, clear, settings, call state, sound off | hello and settings, open a chat, call action, sound label |

Neither side assumes the other is current: an unknown message is ignored, and a capability that was not announced is not offered.
An Android app older than the server serves gets an update screen (`appupdate.tsx`).

## Service worker

`wwwroot/sw.js` never touches `/api` or the socket and never stores a page, so no message is kept by it.

- **Navigation.** Waits 8 s; a failure or a 502, 503, 504 or 530 is retried once after 400 ms, then `offline.html`. A browser's
  prefetch is left alone.
- **Static files** (`js`, `css`, `fonts`, `icons`, `stickers`, `patterns`): network first; a stored copy is used when the network
  fails, hangs for 3 s or answers "away".
- **Push.** Always shows something (a browser may revoke the permission otherwise). One notification per conversation, handled in
  arrival order, so a recall cannot be overtaken. It marks the message delivered, shows nothing audible for the chat in front, and
  for an encrypted chat loads `notice.js` and tries for 5 s to open the words with the keys this browser holds.
- **Tap.** An open window is focused and asked to show the place itself, so a call or a half-sent file is not lost.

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
