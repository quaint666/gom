# Architecture

How Gom fits together, drawn as C4 diagrams (context, containers, components) with sequence diagrams for the six things
that matter most, and the reason behind each choice, in this project's own situation: a chat for family and friends, run by
one person on one server, with a few dozen people and a goal of 1,000 to 5,000 connections as a learning challenge.

For 4.1.0 (2026-12-31) every diagram's steps and numbers were read against the code again, stale statements were corrected, and
the components of the server and the Android app were redrawn. The file that shows each is named beside it. The reasons come from `docs/decisions.md` and `docs/voice-calls.md`, or from H, who said them in a session
(marked). Where no reason was ever written down, the text says **why: not recorded** and does not make one up. The
diagrams are Mermaid, which GitHub draws; the text beside each says the same in words.

The schema, the addresses and the code layout are in [`reference/`](reference/): [database](reference/database.md),
[API](reference/api.md), [server](reference/backend.md) and [pages](reference/frontend.md), [Android app](reference/android.md),
[CI and releases](reference/ci.md); the Linux app has [its own document](desktop.md).

The C4 levels are drawn as Mermaid flowcharts in C4's notation (each box says its name, its kind and technology, and what it
is for; dark blue is a person, blue the system or a container, light blue a component, grey an outside system). Mermaid's own
C4 syntax is marked experimental, and in a test on 2026-12-01 it crossed lines and printed labels over each other, so it is not
used. The journeys are Mermaid sequence diagrams.

Contents: 1 The system, 2 The containers, 3 The server's components, 4 The Android app's components, 5 Six journeys,
6 Where it runs, 7 Why this and not that, 8 What this design does not give.

## 1. The system

```mermaid
flowchart TB
    member["<b>Member</b><br/>[Person]<br/>Family or friend with an account,<br/>on the web, in the Android app<br/>or in the Linux app"]:::person
    owner["<b>Owner</b><br/>[Person]<br/>The one person who runs this Gom:<br/>invites, approves requests, trims storage"]:::person
    gom["<b>Gom</b><br/>[Software system]<br/>A small chat: messages, groups, pictures,<br/>files, voice and video calls,<br/>audio rooms, encrypted chats"]:::system
    webpush["<b>Browser push services</b><br/>[External system]<br/>Google, Mozilla, Apple and Microsoft:<br/>deliver Web Push to browsers"]:::ext
    fcm["<b>Firebase Cloud Messaging</b><br/>[External system]<br/>Wakes the Android app,<br/>carries ids, never words"]:::ext
    turn["<b>Cloudflare Realtime TURN</b><br/>[External system]<br/>Relays calls and rooms when two devices<br/>cannot reach each other"]:::ext
    member -->|"Chats and calls<br/>HTTPS, WebSocket"| gom
    owner -->|"Administers<br/>HTTPS"| gom
    gom -->|"Sends encrypted pushes<br/>HTTPS"| webpush
    gom -->|"Sends data-only pushes<br/>HTTPS"| fcm
    gom -->|"Issues and revokes relay logins<br/>HTTPS"| turn
    member -.->|"Calls and rooms, only when relayed<br/>WebRTC"| turn
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef ext fill:#999,stroke:#6b6b6b,color:#fff
    classDef container fill:#438dd5,stroke:#2e6295,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
```

Gom is one system with two kinds of people. A **member** has an account that the owner invited them to make (or that the owner
approved after a request). Any member can make sticker packs; the **owner** is a member who can also invite, approve, lock, remove
or make standard any sticker pack and trim old files and messages. Joining is by an invite link, or by a request that the owner approves; nobody else can open the door
(`Auth/SignUpEndpoints.cs`, `Auth/LinkEndpoints.cs`).

Three outside services take part, and each is optional: Gom works without any of them, though a call with no relay set up
still hands each device the address of Cloudflare's STUN server (`Turn__Stun` names another).
- **Browser push services** carry notifications to browsers. The server sends an encrypted message to an address the browser
  gave it, and only to addresses at known push services (`Push/PushOptions.cs`, `Hosts`).
- **Firebase Cloud Messaging** wakes the Android app, for messages and for a ringing call. What it carries is ids; the app
  fetches the words itself, so Google never sees a name or a message (decision of 2026-11-26, message pushes).
- **Cloudflare Realtime TURN** relays a call's or a room's sound and pictures only when two devices cannot connect directly. The server's part is asking
  Cloudflare for a short login and revoking it (`Chat/Turn.cs`); the audio never passes through Gom's server.

## 2. The containers

```mermaid
flowchart TB
    member["<b>Member</b><br/>[Person]"]:::person
    subgraph gom ["Gom [Software system]"]
        direction TB
        pages["<b>Pages</b><br/>[Container: TypeScript, Preact,<br/>one bundle and a service worker]<br/>Chat, settings, sign-in,<br/>runs in any browser"]:::container
        app["<b>Android app</b><br/>[Container: Kotlin,<br/>Compose, WebRTC]<br/>Its own screens, notifications,<br/>calls, rooms and encryption"]:::container
        desktop["<b>Desktop app</b><br/>[Container: Electron, TypeScript]<br/>Shows the pages in a window, adds<br/>a tray icon and notifications"]:::container
        server["<b>Server</b><br/>[Container: ASP.NET Core 10, Kestrel]<br/>REST API, the /ws socket,<br/>the pages, background jobs"]:::container
        db[("<b>PostgreSQL 19</b><br/>[Container: EF Core 10, Npgsql]<br/>Accounts, sessions, conversations,<br/>messages and their event stream,<br/>calls, push registrations")]:::container
        files[("<b>Uploads folder</b><br/>[Container: files on disk,<br/>behind IBlobStore]<br/>Pictures, files, videos,<br/>sounds, avatars, covers, stickers")]:::container
    end
    webpush["<b>Browser push services</b><br/>[External system]"]:::ext
    fcm["<b>Firebase Cloud Messaging</b><br/>[External system]"]:::ext
    turn["<b>Cloudflare Realtime TURN</b><br/>[External system]"]:::ext
    member -->|"Uses in a browser"| pages
    member -->|"Uses on Android"| app
    member -->|"Uses on Linux"| desktop
    desktop -->|"Carries and shows"| pages
    app -->|"REST and WebSocket<br/>HTTPS, wss"| server
    pages -->|"REST and WebSocket<br/>HTTPS, wss"| server
    app -->|"Call steps, notification words<br/>HTTPS, and a socket during a call"| server
    server -->|"SQL"| db
    server -->|"Disk"| files
    server -->|"Web Push"| webpush
    server -->|"Wake-ups"| fcm
    server -->|"Relay logins"| turn
    fcm -.->|"Delivers"| app
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef ext fill:#999,stroke:#6b6b6b,color:#fff
    classDef container fill:#438dd5,stroke:#2e6295,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
```

- **Server** (`src/Gom.Web`) is a single ASP.NET Core process: Kestrel, the REST API under `/api`, one WebSocket at `/ws`, the
  pages, and the background jobs. It holds no state that matters in memory: the database is the truth and live delivery is a
  convenience. The few things it keeps in memory are chosen (the call set-up data, the open sockets, the rate-limit buckets, the
  linking requests; `reference/backend.md` lists them all).
- **PostgreSQL** keeps everything except file bytes. Messages are rows plus an ordered event stream per conversation
  (`Data/GomDbContext.cs`: `Messages`, `Events`, and the rest).
- **The uploads folder** keeps the bytes of pictures, files, videos, sounds, avatars, covers and stickers, named by random ids. It is
  reached only through `IBlobStore` (`Uploads/IBlobStore.cs`, `Uploads/DiskBlobStore.cs`). It must be backed up with the
  database: a message row names its files by id (`docs/operations.md`).
- **Pages** are what a browser runs: one shell HTML per route with its page name and limits filled in, one script bundle
  for all of them, and further bundles loaded only when needed (encrypted chats, keys, linking, reporting, and a video converter,
  loaded when a video is picked) (`Pages.cs`, `Assets.cs`,
  `Scripts/main.ts`, `build.mjs`). The converter also copies a video it cannot convert into a clean MP4 and draws an AVIF, HEIC or
  TIFF again as JPEG (`Scripts/video.ts`); its workers come from a file of their own (`video-worker.js`), as the content policy
  runs none from `blob:` (the Linux app does not run this one, so a transparent video is copied there, not converted). A HEIC the
  browser cannot read is decoded by libheif-js in `heic-worker.js` (`Scripts/heic/`), about 2 MB, fetched only then. A worker runs
  under the policy of its own script, so `'wasm-unsafe-eval'` is given to that file alone (`SecurityHeaders.cs`, and the Linux app's
  `bundle.ts`); it may make no request and load nothing. A service worker (`wwwroot/sw.js`) keeps the static files, shows
  the "no connection" page (`offline.html`, in the language the pages' own rule picks, with a button for the other, and trying again
  after 1, 5, 15 and then every 60 s) when a page cannot be fetched or the server answers 502, 503, 504 or 530, and shows
  notifications (to show an encrypted message's words it loads `notice.js` and reads `/api`, section 5.3); its cache never takes `/api`,
  the socket or a page. Chats, Contacts and Settings are one page
  once loaded (`Scripts/shell.ts`): the three screens sit side by side in the document and the tab bar shows one, so changing place
  loads nothing, the socket and the lists stay, and the address (`/`, `/friends`, `/settings`) still moves so a reload, a link and
  Back work; every other route is its own page as before.
- **The Android app** (`android/`) draws its own screens over the same API and socket, with notifications from FCM, calls with
  Android's own call system and audio rooms (`docs/voice-calls.md`), encrypted chats, its own "can't reach Gom" screen, and
  https App Links for invite links (the server vouches for the app in `/.well-known/assetlinks.json`, from settings).
- **The desktop app** (`desktop/`, for Linux) is the same pages, carried in the app, in an Electron window, plus a tray icon and desktop notifications, an alert for
  a ringing call with Mute and Hang up in the tray (and `gom-desktop --toggle-mute` for a key the person binds), its own "cannot connect"
  page and a page that loads again by itself when its process dies, and a pasted invite that lands on the join page. A
  desktop window has no push service, so the page, which holds the live connection, asks the app to show each notification through a
  small bridge (`Scripts/desktop.ts` is its side, `desktop/src/protocol.ts` the app's). The window shows only the server's own origin, and
  the app answers its pages and files from its own copy, so only `/api` and the socket reach the server; `docs/desktop.md` says how it works and what it does not do.

## 3. The server's components

```mermaid
flowchart LR
    subgraph server ["Server [Container: src/Gom.Web, ASP.NET Core 10]"]
        direction LR
        pagesc["<b>Pages and assets</b><br/>[Component: Pages.cs, Assets.cs]<br/>One HTML shell per route,<br/>fingerprinted scripts and styles,<br/>the page version"]:::component
        auth["<b>Auth</b><br/>[Component: Auth/]<br/>Sign-up, sign-in, sessions, two-step,<br/>invites, reset, account deletion,<br/>Origin check, security headers"]:::component
        social["<b>Social</b><br/>[Component: Social/]<br/>Friends, blocks, conversations,<br/>groups, threads, audio rooms,<br/>reports"]:::component
        keys["<b>Keys</b><br/>[Component: Keys/]<br/>Encryption's server part: public keys,<br/>sealed backups, MLS steps in order,<br/>linking. Opens nothing"]:::component
        messages["<b>Messages</b><br/>[Component: Chat/Message*.cs]<br/>Send, history, search, edit, recall,<br/>reactions, pins, read positions"]:::component
        live["<b>Live delivery</b><br/>[Component: Chat/Live/]<br/>The /ws endpoint, the registry of sockets,<br/>one queue and one writer per socket"]:::component
        uploads["<b>Uploads</b><br/>[Component: Uploads/]<br/>Upload, picture and video handling,<br/>avatars, covers, trims, the blob store"]:::component
        push["<b>Notifications</b><br/>[Component: Push/]<br/>A bounded queue, the sender for<br/>Web Push and FCM, the call pusher"]:::component
        calls["<b>Calls</b><br/>[Component: Chat/Call*.cs, Chat/Turn.cs]<br/>Call steps, set-up data in memory,<br/>relay logins, the sweeper"]:::component
        jobs["<b>Background jobs</b><br/>[Component: the janitors]<br/>Unused uploads, leftover files, closed groups,<br/>disappearing and contact messages,<br/>old reports and welcomes, silent calls"]:::component
    end
    db[("<b>PostgreSQL</b><br/>[Container]")]:::container
    files[("<b>Uploads folder</b><br/>[Container]")]:::container
    pushext["<b>Browser push services, FCM</b><br/>[External system]"]:::ext
    turn["<b>Cloudflare TURN</b><br/>[External system]"]:::ext
    messages -->|"after the commit"| live
    messages -->|"after the commit"| push
    social -->|"tells devices to reload their list"| live
    keys -->|"keys changed"| live
    messages -->|"may this be sealed here?"| keys
    calls -->|"call frames"| live
    calls -->|"ring and stop"| push
    social -->|"friend requests, talk in a room"| push
    social -->|"rooms: relay logins, signal frames"| calls
    auth -->|"account notices"| live
    auth -->|"notices, join requests, contact messages"| push
    jobs -->|"lists changed"| live
    uploads -->|"bytes"| files
    jobs -->|"deletes files"| files
    push -->|"pushes"| pushext
    calls -->|"relay logins"| turn
    server -->|"every component reads and writes through EF Core"| db
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef ext fill:#999,stroke:#6b6b6b,color:#fff
    classDef container fill:#438dd5,stroke:#2e6295,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
```

What each part is for, and the file that shows it:

- **Auth** (`Auth/`). A person signs in with a Gom ID and a password (PBKDF2, 600,000 rounds, `PasswordService.cs`); an optional
  second step is a 6-digit code from an authenticator app (`Totp.cs`, `TwoStepEndpoints.cs`), its key kept sealed under the server's own
  key (`TwoStepKeys.cs`, setting `TwoStep__EncryptionKey`, required). A session is a random token in
  the `__Host-gom` cookie (`SessionCookie.cs`), and the database keeps only its hash (`SessionAuthentication.cs`). It lasts
  30 days after its last use, with no longest age unless `Auth__SessionMaxDays` is set; signing a device out, changing the password
  or a reset ends it at once. Every request
  that changes something, and the WebSocket upgrade, must name one of Gom's own origins (`OriginCheck.cs`). Sign-in attempts
  are slowed two ways (`SignInAttempts.cs`): short waits kept in memory per Gom ID and per address (`SignInThrottle.cs`), and a
  count kept in the database per Gom ID and device (`sign_in_counts`), which holds every try for an hour after the 10th and 20th
  wrong one in a row and refuses them from the 30th. A browser that has signed someone in carries the `__Host-gom_device` cookie,
  new at each sign-in, its hash in `known_devices` (`DeviceCookie.cs`): its tries are counted apart, so a stranger cannot close
  the owner out. It signs nobody in. A new or reset password forgets all of the account's but the browser doing it. An ID that does not exist is counted and answered the same way. Hashing runs in a bounded
  number of slots (`HashLimiter.cs`).
  The person signs out one device or all others in Settings (`AuthEndpoints.cs`): the sessions are marked as ended by
  them (`sessions.ended_by_person`) and their encryption devices removed in one transaction. A later request with such a
  cookie gets 401 `ended_by_you` with the account's id (`SessionAuthentication.cs`), and the page wipes that account's keys
  before going on (`Scripts/api.ts`); "all others" also marks sessions that had already ended another way and removes
  every other device of the person by account, not by session, keeping the one the page names as its own; the sign-in page asks `GET /api/me` for this, since a device sent there may have asked
  nothing. Signing out, ending one's own session, deleting the account and withdrawing a request send
  `Clear-Site-Data: "cache"` (`SessionCookie.Clear`); a browser may ignore it.
  The owner who forgot the password runs `--owner-reset-link` on the server: a 30-minute reset link on the command's output.
  The secret of an invite or reset link comes after `#` (`/join/#…`), which a browser never sends; the page reads it there and
  sends it in a `Gom-Link` header, so no server or proxy log holds it. A link made before has it in the path until it expires.
  A two-step code is taken for its 30 seconds and one step either side (a phone's clock is rarely exact), and once only.
  Security headers, including the Content-Security-Policy that allows only Gom's own scripts and styles, are on every response
  (`SecurityHeaders.cs`).
  A person is told about their own account (`AccountNotices.cs`, table `account_notices`): a new sign-in, shown to the sessions
  older than it until one answers "It was me" or "Not me" (which takes the password and ends the new session); and a password
  change or reset, two-step on or off, or a reset link made for them, shown to every session but the one that did it until
  dismissed. With encryption on, the same cards say a new encryption device, a start-over or a new recovery key, to the sessions
  older than the one that did it (`Keys/KeyEndpoints.cs` writes them in the same transaction). Open pages get a `notices` frame. Who to notify is read before anyone is signed out, so a device a change signs out
  still hears of it. A browser gets the words and the time, which its service worker writes in its own zone; the Android app gets
  only the kind, an id and the time, asks for the words of a new sign-in, and words the rest itself, since it may be signed out.
  Every sign-in, failed try, change and ended session is one log line (`AuthLog.cs`): the account's internal id, never a Gom ID,
  address, password, code or token.
- **Social** (`Social/`). Friendships are one row per pair (smaller id first); a one-to-one conversation exists only between
  friends; a group has a leader, deputies and members; a new member sees only what is said after they join (`joined_seq`).
  A friend request is a pending row that only the person asked can accept, decline or block; they are told when it arrives
  (`FriendNotices`: a `friends` frame to open pages and a push to every device, none when they blocked the asker) and the asker
  is told when it is accepted. Accepting also makes their one-to-one conversation, so each is in the other's list at once.
  Declining is quiet. Joining by an invite link and the owner's own sign-up are the only friendships made without an answer.
  A block is one row, `(blocker, blocked)`. Someone who is not a friend is blocked by account id, only while the two share a
  conversation (not the announcements), and the list of blocked people gives names and ids, never Gom IDs.
- **Threads** (`Social/Threads.cs`, `ThreadEndpoints.cs`; `threads-and-rooms.md`). A thread is a conversation of kind `thread` with
  a `parent_id`, so sending, history, unread and delivery are the ones above. Its member rows are the group's, put in and taken out
  in the same transaction as the group's. It has no keys or settings of its own: whatever asks for them asks the parent, and
  `Conversations.Lock` takes the parent first. The chat list leaves threads out and counts the followed ones on the group's row.
  A group's row names its threads by id, which is how the pages (`chat/threads.tsx`) and the app (`core/chats/Threads.kt`) find a
  thread's group: they draw the thread as that group under its own name, seal and open with the group's keys, and sign the
  thread's id.
- **Audio rooms** (`Social/Rooms.cs`, `RoomEndpoints.cs`). A room is a row of its group, not a conversation; who is in one is a row a
  person (`room_parties`, keyed by the person, so nobody is in two), as a call's holder is. The devices connect to each other: the one
  joining offers to each already there, and the server only passes offers and answers on, stripping all but the relay's addresses
  between a blocked pair. The call sweep takes out whoever went silent, has been alone too long or may no longer be there.
  A talk is one notice line in the group's chat, written when the first person goes in and changed once, to say how long, when the
  room empties (`Rooms.EndTalks`); the first is also a quiet push.
  On the web `rooms/room.tsx` holds the connections, one a person, and draws the room and its bar; `chat/rooms.tsx` is the rooms'
  part of a group's list and the line's Join. It works where calls are the page's own.
  A shared screen (`rooms/share.ts`) is one capture put on each connection's video slot, which every offer carries, so sharing
  needs no new offer; the upload is split between those watching.
  In the Android app `calls/RoomEngine.kt` is the same steps, `RoomRtc.kt` the connections and `RoomService.kt` the foreground
  service that keeps a room going with the screen off; `core/screens/RoomPieces.kt` draws the list's part, the screen and the bar.
  The phone's own screen goes out the same way: `calls/RoomShareActivity.kt` asks Android, the service takes the screen's type,
  and the engine sends the capture once the server has given it the room's one turn.
- **Messages** (`Chat/MessageEndpoints.cs` sends, `MessageReading.cs` reads, `MessageActions.cs` changes). The send path is in section 5.1. History is paged by sequence number, not time.
  Search ignores capitals and accents through a trigram index on the messages (made by the `Initial` migration).
- **Live delivery** (`Chat/Live/`). `SocketEndpoint` accepts the upgrade; `ConnectionRegistry` holds at most five sockets per
  person (the oldest is closed with 1008 to make room; a page in view then stops and says so, a hidden one comes back after
  some minutes, `Scripts/chat/live.ts`) and ends a person's or a session's sockets with 4401 when a session
  ends; each `Connection` is a bounded queue (64 frames) with one writer loop; `LiveDelivery` decides who is told, reading
  membership at that moment. Section 5.2 follows a socket.
- **Uploads** (`Uploads/`). A picture is decoded within memory and pixel limits, turned upright, scaled down and stored as WebP,
  so none of the original metadata survives (`ImageProcessor.cs`). Pictures are made one at a time (`ImageLimiter.cs`,
  `Uploads__ImageSlots`), the others waiting their turn; a moving picture is kept with its frames as sent after every one is
  checked, and everything beside them (location, camera, comments) cut out (`MovingMetadata.cs`); an MP4 video is streamed to disk as it arrives and its location taken out in place (`Mp4Location.cs`); anything else is stored as it is and only ever served as a download.
  A profile or group picture is cut to the square the page sends and kept small and large (a moving one's frames as sent, with a still
  square), and a cover to a strip of 8:3 (`AvatarEndpoints.cs`, `CoverEndpoints.cs`); a photo is decoded large enough for the part
  cut. Whoever may see who a person is may fetch their picture and cover (`PeopleEndpoints.MayKnow`; sharing only
  the announcement channel is not enough).
  Bytes go through `IBlobStore`. Limits are settings (`docs/configuration.md`).
- **Notifications** (`Push/`). After a send commits, a job goes on a bounded queue (512); `PushSender` works through it off the
  request path. Section 5.3 follows one.
- **Encryption's keys** (`Keys/`, on unless `Encryption__Enabled` is `false`; `encryption.md`). Its tables: `account_keys` (the public half
  of each person's account key), `devices` (each browser or app that holds the keys, its certificate and its session) and
  `key_backups` (what a new device needs, sealed on the person's own devices; the server cannot open it). `content_keys` holds each chat's content keys as add-only sealed rows per person, generation, chat and key number (`ContentKeyEndpoints.cs`); `retired_account_keys` and `devices.retired_at` keep what a start-over or a replacement replaced, so old signatures can still be checked. `ReplaceEndpoints.cs` replaces a person's keys and password for a lost or stolen device in one transaction (`encryption.md` §6); the page's side is `Scripts/e2e/replace.ts`. `chat_keys` and `key_steps` hold each chat's MLS steps in one order (`ChatKeyEndpoints.cs`). A step names the key packages it could not use (`unusable`), which the server drops. With encryption on the server takes only ciphertext in a one-to-one chat (`messages.ciphertext`, `key_number`, `device_id`, `signature`), only sealed edits (each the next `messages.revision`), only sealed reactions (`sealed_reactions`, deleted with their message by the database, so the version before can still trim), and only files sealed on the sender's device (`attachments.sealed`, `Uploads/SealedUploads.cs`, section 7.25); `EncryptionSwitchStartup` keeps the setting on once one is stored. A group has keys the same way (`chat_keys.people` is who the last step lists, `renew` that someone has come or gone since, `conversation_members.joined_key` the number from which a member is given steps; `encryption.md` §7); once it has them it takes none of these readable either, reactions included (`ChatKeyEndpoints.Encrypted`), and one without keys takes none of these readable either. On the page `Scripts/e2e/` (its own file, `e2e.js`, with the MLS library) seals and opens (files by `blob.ts`, their keys and names by `box.ts`, inside the message); `devices.key_package` and `key_steps.welcome` let a device be added while it is away. `account_keys.encryption_key` (certified by the account key) and the add-only `key_handovers` carry earlier keys to a friend who set up later (`HandoverEndpoints.cs`, `Scripts/e2e/handover.ts`); a group's are in `group_handovers`, one row for each device that handed, `FormerMembers.cs` gives the public keys of those who left, and `WelcomeCleaner.cs` deletes welcomes after 83 days; a step may start a stuck chat's keys again (`key_steps.restart`, `encryption.md` §7). A group's keys on a device are `Scripts/e2e/group.ts`, with its signed member list in `list.ts` and Gom's checks of every change in `rules.ts` (`encryption.md` §4); `groups.ts` is what the chat page sees of it, and `groupviews.tsx` draws into elements the page leaves to it (`Scripts/chat/sealed.ts`), with `e2e.js`'s own copy of Preact. The safety number and the verified mark are the session's (`Scripts/e2e/safety.ts`), drawn by `Scripts/chat/safety.tsx`. `Keys/DeviceLinkEndpoints.cs` passes sealed keys between a person's devices when one is linked by QR code (section 5.5). `kept_pins` holds the pins and marks each person's devices share, sealed under the backup key (`PinEndpoints.cs`, `Scripts/e2e/pins.ts`). Search in an encrypted chat is `Scripts/e2e/search.ts`, over the ordinary history requests. The server checks sizes and
  whose they are, never signatures. Every write holds the person's lock and looks at the session again. Ending a session removes its
  device; deleting an account removes all three, except that someone with encrypted messages stored keeps the public halves, retired
  (E2E-19). With it on, what is said in one-to-one chats and in groups that have keys is encrypted, edits and reactions too; the
  announcement channel is not. What the page sends to an encrypted chat it seals first (`encryption.md` §7). Section 5.5 follows the keys.
- **Calls** (`Chat/Call*.cs`, `Chat/Turn.cs`, `Push/CallPusher.cs`). Section 5.4 follows one. Video: the server decides when a
  call may carry a picture and passes on each camera going on or off (`Chat/CallVideo.cs`); the page films and shows
  (`Scripts/calls/video.ts`), and so does the app (`calls/WebRtcMedia.kt`, `calls/CallScreen.kt`). Screen sharing: a second video
  stream, offered when every device that would ring shows one; the server holds who is sharing (`Chat/CallScreen.cs`), a computer's
  page shares and mixes in its sound (`Scripts/calls/screen.ts`, `mix.ts`), the app shares its phone's screen
  (`calls/ScreenCapture.kt`) with what the phone plays mixed into the microphone
  (`calls/PhoneSound.kt`), and pages and the app watch.
- **Background jobs.** `AttachmentJanitor` deletes uploads no message took within 24 hours; `OrphanJanitor` deletes, at start and daily, stored
  files over a day old that no database row names (none when they are more than 20 and more than half of all); `DisappearingJanitor` deletes due
  messages every 30 seconds; `EndedJanitor` deletes, at start and hourly, sessions, links, account notices, known devices and
sign-in counts that are over; `ConsistencyJanitor` checks at start and daily what no database rule can, and only says in the
log what is wrong; `ContactJanitor`, `ReportJanitor` and `WelcomeJanitor` age out contact messages, reports and MLS welcomes, hourly; `CallSweeper` (run by `CallJanitor`) ends calls that
  rang out or went silent; `TurnRevoker` takes relay logins back; `GroupPurger` takes a closed group's messages, files and row
  out (a disband, a leader leaving alone, the owner deleting an empty group: the request only marks the group closed, with
  `conversations.closed_at`, and answers; the purge runs at once in the background and again at start and every five minutes,
  so a restart in the middle only delays it).
- **Failures** (`ServerFailures.cs`). A request the server cannot answer gets `{ "error": "server", "requestId": … }`, and one
  `fail:` line carries that number and the route. EF's own `fail:` lines for refused commands and saves are turned down to debug,
  since the app catches the expected ones (the same thing sent twice at once) and a `fail:` line raises an alert.
- **Where shared code lives.** A file named `…Endpoints` holds only what answers requests. What two features or a background job
  both need has a file of its own beside them (`Chat/CallRecords.cs`, `Social/GroupAdmission.cs`, `Social/Friendships.cs`, …), as
  do the shapes sent to the page (`Chat/MessageDtos.cs`, `Uploads/AttachmentDto.cs`) and the one refusal helper (`ApiErrors.cs`).
  Services are checked at start in every environment, so one wired up wrongly stops the start.

`Program.cs` maps its endpoints in groups (`MapAuth`, `MapMessages`, `MapSocket` and so on), and every page route is the same
shell with its own page name.

## 4. The Android app's components

The app is its own client of the server's API and socket, not the pages in a web view (until 3.7.0 it was). The call
components (`CallService` to `CallActivity` below) are the module `android/calls/`.

```mermaid
flowchart TB
    fcm["<b>Firebase Cloud Messaging</b><br/>[External system]"]:::ext
    subgraph app ["Android app [Container: android/]"]
        direction TB
        main["<b>MainActivity, NativeApp</b><br/>[Component: Kotlin, app/]<br/>The process, links, shares<br/>and tapped notifications"]:::component
        screens["<b>Screens and what they keep</b><br/>[Component: Compose, core/]<br/>Chats, contacts, settings,<br/>the phone's copies"]:::component
        e2e["<b>Encryption</b><br/>[Component: core/e2e, mls/ in Rust]<br/>Keys, MLS, sealing and opening,<br/>linking"]:::component
        net["<b>GomHttp</b><br/>[Component: net/]<br/>Requests, cookies, retries,<br/>the app's release"]:::component
        pushsvc["<b>PushService, Notices, Registration</b><br/>[Component: FCM, notices/]<br/>Registers the app, fetches a message's<br/>words, shows the notification"]:::component
        callsvc["<b>CallService, RoomService</b><br/>[Component: foreground services]<br/>Ring, hold the call or room,<br/>own the microphone"]:::component
        engine["<b>CallEngine, RoomEngine</b><br/>[Component: Kotlin]<br/>The state machines and the<br/>server's protocols"]:::component
        media["<b>WebRtcMedia, RoomRtc</b><br/>[Component: WebRTC]<br/>Peer connections, sound,<br/>pictures"]:::component
        screen["<b>CallActivity, CallScreen, Ringer</b><br/>[Component: Compose]<br/>The ringing and in-call screens<br/>over the lock screen"]:::component
    end
    srv["<b>Server</b><br/>[Container: ASP.NET Core]"]:::container
    fcm -->|"data-only pushes"| pushsvc
    pushsvc -->|"a ring starts it"| callsvc
    main -->|"shows"| screens
    screens -->|"starts a call or joins a room"| callsvc
    screens -->|"seals and opens"| e2e
    screens -->|"asks through"| net
    e2e -->|"keys and steps"| net
    callsvc -->|"drives"| engine
    callsvc -->|"shows"| screen
    engine -->|"sound and pictures"| media
    net -->|"HTTPS, socket"| srv
    pushsvc -->|"fetches the words with the app's session"| srv
    engine -->|"HTTPS, socket"| srv
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef ext fill:#999,stroke:#6b6b6b,color:#fff
    classDef container fill:#438dd5,stroke:#2e6295,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
```

- When Gom cannot be reached and nothing is kept to show (`CannotReachScreen.kt`), "Try again" asks now, and by itself
  after 1, 5, 15 and then every 60 s, or at once when the network returns.
- An invite link (`https://<the build's server>/join/#<token>`) opens the app and not the browser: the manifest's filter is `autoVerify`, and
  Android checks the server's `assetlinks.json` (the package and the signing keys' fingerprints, which are server settings, never in the
  repository). Where the check has not passed, the link opens a chooser or the browser, as any link does (`docs/android.md`). The same
  file says the app may use the logins saved for the site, so a password manager can offer it what was saved from a page.
- "Share" in another app lists Gom (an `ACTION_SEND` / `ACTION_SEND_MULTIPLE` filter on `MainActivity`, any type); what the app
  does with it is under "Sharing and shortcuts" below. There is no web equivalent.
- A message arrives as a data-only FCM push with ids; the app fetches the words with its session (`GET /api/push/notice`) and
  builds the notification itself (`PushService.kt`, and `Notices.kt` of `android/notices/`).
- A ring starts `CallService` as a foreground service registered with Android's call system (`CallsManager`), so the screen can
  come up over the lock screen and the microphone stays on in the background. The app opens its own socket only during a call
  (`CallSocket.kt`) and uses its own cookie, so there is no second sign-in (`CallServer.kt`). Since no socket is open while
  it rings, the app also stops a ring by itself, 5 seconds past the ringing time, and keeps a tap or a `call-end` that arrives
  before it has read the call; a read that gets no answer is tried again while the call can still ring (`PendingRing.kt`).
- Calls on the web page itself use the same server steps through `Scripts/calls/`, with the browser's own WebRTC; they work only
  while a Gom page is open.
- A page on a phone held sideways shows their shared screen at full height with a panel beside it (`Scripts/calls/sidepanel.tsx`);
  upright, a button turns the phone where the browser can lock the orientation (`turn.ts`).

**The MLS library** (`android/mls/`; `core/` is built on it).
`rust/` wraps OpenMLS with a UniFFI interface that offers Kotlin what `Scripts/e2e/mls.ts` offers the page, on suite 0x0010
(X-Wing, AES-128-GCM, SHA-256, Ed25519), with the RustCrypto provider. A group's state is a value: each call takes the saved bytes
and gives new ones, so a refused or untaken step leaves nothing behind. OpenMLS has no callback that judges a credential, so the
library does it itself on every call that takes a group, a welcome or a step, and on every one that sends: the rules of `trust.ts`
and `chat.ts` (E2E-44 to E2E-46), from the people and pinned keys the caller passes in. Lifetimes of key packages already in a group
are not judged, as ts-mls does not. The saved state holds private keys, which the app seals for the disk (`e2e/PhoneKeys.kt`). It
also signs and checks messages (Ed25519, which Android itself has only from API 33).
`rust/tests/web-vectors.json` holds what the web's code made, which the library must still read and match.
A group's calls also take the member list's rules (`rules.rs`, the web's `rules.ts`; `list.rs`, `list.ts`): the list is group
context extension `0xF0A0`, which every key package of the library says it has, and every step, welcome and group information
is judged by it before it is kept, its own steps too. The caller says whether the chat is a group (`Chat`), so a server cannot
offer a group without a list; a device joins nothing at a key number it has passed (`floor`). To read a group before joining it,
a throwaway key joins it and nothing of that is kept, as OpenMLS shows the tree only to one inside. A device joining by itself
takes out at most its own person's place, in a one-to-one chat too. Keys taken in place of ones the device held and could not
follow, joined again or started again (E2E-89), are judged by the list it last held and the new start the server tells of
(`Before`), as the web's `inPlaceOf` does. `tests/vectors/group-keys.json` is the web's and the
library's.

**How the app asks Gom** (`android/net/`). `GomHttp` is the client: the server's own `Origin`, the app's release
(`Gom-App-Version`, and `?app=` on a socket) and a user agent that names the Android app, the cookies of a `SessionCookies`
(on the phone `CookieStore`), a renewed or removed cookie taken from the answer, and no redirect followed.

**The app's core** (`android/core/`). `CookieStore` keeps only Gom's two cookies,
sealed with AES-GCM under a key in Android Keystore, in the folder that is never backed up (SEC-29). `CarryOver` is the first start after the web-view app
(ACC-35): it reads the web view's cookies, stores them and asks `GET /api/me`. Gom's answer deletes the web view's cookies and
site data; no answer, or one that is not Gom's, deletes nothing and a later start tries again; a refused session leads to sign-in,
and only one the person ended also deletes what the web view held, its keys with it (ACC-31). It runs from the screens and
also from a push, a notification's button and the update itself (`UpdatedReceiver`), since a push can come before the person opens
the app (PLT-54); once nothing is left to take over it says so and does not look again. The push address, Android's permission and
the notification channels stay with the package and the server ties the address to the session, so nothing is turned on again.
The app answers to the web-view app's names for its main screen (an alias) and its notification receiver, so that a
home-screen icon and a notification posted before the update still work (PLT-55).

The core reads the server's answers forgivingly (PLT-41): `ClientAddress` (`GET /api/client`, the last answer kept), `Me` and the
socket's `Frame`s ignore a field they do not know, pass over a frame they do not know and keep an unknown event's number. Its
tests decode every release folder of `tests/contract/`. Once the server's lowest release is above the app's, or a request is
answered `app_update_required`, `GomHttp` sends only `GET /api/client` and the sign-out (PLT-38), and `UpdateGate` puts
`UpdateScreen` in place of everything: Compose without Material, its words (`:shared`) in the account's language (ACC-14) and its
colours in the account's pair.

The socket, the chat list and what waits to be sent belong to the person, not to a screen (`screens/PersonChats.kt`, taken from
`Gom`): every window that shows chats shares one, so nothing is sent from two queues, and the socket stops when the last window
leaves the front. Which chat is on screen is told by the window on top (`notify/Watching.kt`, `screens/OnTop.kt`), since a
window with another over it is not paused.

**Sharing and shortcuts** (`core/share/`, `screens/SharePicker.kt`). Reading another app's "Share" and holding its
copies is `android/shares/`. The app copies into its no-backup folder and asks which chat in
place of whatever is open. The chat chosen gets the words in its field and the files in its tray; nothing is sent. A
share nobody used is deleted after 15 minutes, and one made while signed in is not offered once that sign-in has ended. A tray sends a
file up as soon as it has it, so nothing is added until it is known how the chat takes it (`core/share/ShareInto.kt`): a phone that
holds its account's keys takes a share into any chat it can write in, and the tray seals what an encrypted chat gets; a phone
without them takes one only into a chat known to take readable things (`e2e/Readable.kt`), and the list says why the others are
missing. The four newest chats are Android
shortcuts, and places in its share sheet (`res/xml/shortcuts.xml`), never a hidden one or one with hidden words; they are set
again whenever the list changes and removed at sign-out, so a chat that goes while the app is closed keeps its shortcut until
the list is next read.

**Bubbles** (`nativeapp/BubbleActivity.kt`, `core/screens/BubbleScreen.kt`, `Bubbles.kt` of `android/notices/`). A chat's notification at the
level "words" carries a long-lived shortcut and the details of a bubble, so Android offers to keep that chat as one (NOT-27);
never a hidden chat or one with hidden words, whose bubble goes when they are hidden (NOT-28). The bubble is a second window
over the same `ConversationScreen`, sharing the app's one socket and queue (`PersonChats`); everything else in it opens the
whole app. Back is left to Android there, which closes the bubble; the app cannot do that itself. The shortcut's icon is what
Android draws the bubble with, so it is drawn from the chat's picture, or its initials (`core/share/ChatFace.kt`). Android takes a bubble down with its notification, and drops it if the notification is posted again without the
bubble's details, so every message post carries them, and reading a bubbled chat hides its notification instead of cancelling
it (NOT-29). Signing out or hiding also deletes the per-chat settings Android makes, which carry the chat's name.

**The owner's screens** (`core/owner/`, `core/screens/Owner*.kt`). Join requests, contact messages, invites,
members, sticker packs, reports and storage are each a screen of the app over the same requests the pages make; none opens a
browser. Their words are the pages' (`Scripts/strings/`, generated into `:shared`). A trim has 5 minutes to answer, other requests
the usual time, and a new invite or reset link is shown once and never saved on the phone.

**The core's sealed formats** (`android/core/src/main/kotlin/io/github/quaint666/gom/core/e2e/`) read and write an encrypted chat's bytes as
the web does (`docs/encryption.md` §7): sealed files, messages, the list of a message's files with its strict reader and name
cleaning, and reactions, checked against the web's own `tests/vectors/encrypted-files.json`. The JSON inside them has its own
small reader and writer, so a unit test and a phone judge it alike. The device's Ed25519 signature is passed in, as Android
has no Ed25519 of its own before API 33.

**Recovery keys and linking in the app** (`e2e/KeyFlows.kt`, `screens/KeyGate.kt`, `screens/EncryptionSettings.kt`). With
encryption on, a gate stands before the chats as the web's does; Settings › Encryption links a device, checks the recovery key and
makes a new one; a phone also scans the code a computer shows. A new key lives in the app's memory only. It can be copied or saved in the phone's password manager with Android's
Credential Manager (`screens/PasswordManager.kt`), under the web's name for it, and a phone without keys can take it from there. Linking is sealed with HPKE in `android/mls/`, its code drawn and read
with ZXing, the camera run with camera2.

**Replacing the keys for a lost device in the app** (`e2e/Replace.kt`, `screens/ReplaceKeys.kt`), as the web's `replace.ts`:
catch up, gather every key and pin from the backup, the handovers and the phone, seal them under new keys and send one request.
The new keys are kept beside the old until the server's answer is known, and the recovery-key question at the next start settles
a lost one. A replaced phone still holds each chat's group as the old device: it joins again as the new one, judging what it
joins by the number it last held.

**Nothing readable into an encrypted chat** (`e2e/Readable.kt`). The server's refusal would come after the words had reached it,
so the app asks itself before each waiting message is posted, and before an edit or a reaction: with encryption on, never in a
one-to-one chat, and in a group only while `GET /api/keys/chats/{id}` says it has no keys. While that cannot be told, a message
waits. A chat seen to be encrypted is remembered on the phone and stays so, whatever the server says later.

**A one-to-one chat's keys** (`e2e/ChatSync.kt`) are the web's `chat.ts` and `trust.ts` in Kotlin: pin each person's account
key, apply the steps, join or make the group, take out and add devices, and keep a step only once the server has taken it. The key
API (`e2e/KeyServer.kt`), the store and the MLS library are passed in; on the phone the library is `android/mls/`
(`e2e/PhoneMls.kt`, so building `core/` needs Rust and the NDK) and the store is `e2e/PhoneKeys.kt`: the person's and this
device's keys, group states, content keys and pins, one file each, sealed with its name under an Android Keystore key, where no
backup reaches (E2E-113); signing out wipes them. `e2e/DeviceKeys.kt` takes the person's keys onto the phone (its own certified
device key, joined on the server) and keeps a key package published (E2E-71). The phone gets the keys by the recovery key, typed or from a password manager, or by a linking code.

**A group's keys in the app** (`e2e/GroupSync.kt`, the web's `group.ts`; `screens/GroupKeysBar.kt`). The signed member list is
read through the library, which judges every step, welcome and group by it, also a changed key that waits. A device follows,
joins again (by the list it last held and the new start the server tells of), lists whom a member lets in or adds, takes off who
has gone, hands earlier keys on from each person's first number, checks what former members said, and deletes a left group's
keys. A group's first keys are made only to seal the first thing sent from a phone with its person's keys (the outbox asks;
opening a chat makes none), and stuck keys are started again after a confirmation (`e2e/Restart.kt`, the web's `restart.ts`). The
lines of the thread (first keys, who added whom as the library names the step's maker, a changed key, a new start) are kept
sealed on the phone (`e2e/KeyLines.kt`); the group's information lists whom the keys are for with their safety numbers. A sealed
message's mentions of you or "@all" are lit only where its opened words hold them.

**Sending and reading** (`e2e/E2e.kt`, `e2e/Session.kt`, the web's `session.ts`, `handing.ts` and `pins.ts`). At each start and
each new connection the app asks whether the server still knows this device: one removed elsewhere wipes its keys, one whose keys
no longer match keeps them unused. What goes into a one-to-one chat or a group with keys is sealed, stickers,
files and voice messages too (below), never sent readable. Opening a message takes the key from the phone, the person's backup, a handover or
by catching up (`screens/OpenedWords.kt`). What was opened, words and reactions, is kept beside the phone's copies, sealed
(`e2e/Shelf.kt`, MSG-66), so a chat draws whole at the next start before any key is fetched; the copies themselves hold what the
server holds, and the messages waiting to be sent are sealed under the Keystore key. The keyboard is asked not to learn what is typed there
(`screens/NoLearning.kt`). Handing earlier keys on uses HPKE from the MLS library (`android/mls/rust/src/handover.rs`), as Android
has X25519 only from API 33. A one-to-one chat's information shows its safety number, where the other is marked verified
(`screens/SafetyInfo.kt`). A report of an encrypted message carries that message's key alone. Searching an encrypted chat reads
its history back on the phone and matches there (`thread/OpenedSearch.kt`); whether a chat is plain is judged before each search,
so the words go to the server only for one that is. A notification of an encrypted message is opened by the app
(`notify/SealedNotice.kt`), at the level "words" only; Reply is offered only when its words are shown and the chat is one-to-one,
and is sealed as any message. One that is refused is not sent: its words are kept under the Keystore key until the chat is next
opened, and put in its message field.

**Changing what was sent** (`thread/Changes.kt`, the web's `changes.ts`): an edit of a sealed message is sealed again under the
newest key as the next revision, with the same list of files, and a reaction is sealed for its message and person, in a
one-to-one chat and in a group with keys alike. The server's
sealed reactions are opened with the messages and put with the readable ones.

**Sealed uploads.** The upload tray asks `ReadableWords` before each upload. For a chat that takes nothing readable it first
catches up with the chat's keys, so that one nothing can be sealed for is refused before a file is read or a video made ready.
It then draws a
still picture again (`send/SealedPicture.kt`), or takes what is beside its frames out of a moving one (`e2e/MovingStrip.kt`,
checked against `tests/vectors/moving-pictures.json`), seals it and its small version, and sends only those. A video is first
made ready as for any chat (below); it and any other file have their location taken out or are refused (`send/SealedMedia.kt`,
the web's `media.ts`), and are sealed into a second file a chunk at a time, so that they are never held whole in memory.
Receiving, what opens
each file comes from inside its message and is held in memory by `AttachmentPictures`, which fetches, checks and opens it; a
video or file received this way can be saved. A sealed video plays in the viewer as a plain one does, but is fetched and checked
whole, in memory, before the player gets any of it, and only if it is an MP4. Those keys are let go with the message, at sign-out
and with the app.

**Saved logins.** A form that had a password accepted tells Android's autofill (`screens/SaveOffer.kt`), which then offers to
save it: a screen that changes in place is not told by itself. The app names its server's site (`asset_statements`, from the
build's address), and the site's `assetlinks.json` allows it, so that what was saved from a page is offered in the app.

**The app's screens** (`android/core/src/main/kotlin/io/github/quaint666/gom/core/screens/`, Compose without Material, drawn in Gom's own look). `GomScreens` is the
app from its first screen: signed out it is sign-in and nothing of anyone's (ACC-36), the code step and a new backup code after
it, and until the chat list is built, who is signed in. It asks `Account`, which holds what each screen sends; a new backup code is
sealed under the cookies' Keystore key until the person says it is saved (ACC-40). What is typed is the screen's saved state,
which Android holds in memory and never writes to disk (ACC-37), and the activity redraws itself for a turned screen, so a
request under way goes on. The privacy, terms, account-deletion, help and what's-new pages are drawn by the app
(`PublicPageScreen`) over the screen they were opened from, from the words `GET /api/pages/{language}` gives (PLT-56); with a
server that does not give them, they are the web pages in a web view with no bridge and no cookie, which leaves for the browser
anything else (ACC-39). Opening the app asks the server for each thing once: what would be asked again when the socket connects
waits until the socket has said how it stands, two seconds at most (PLT-57). The other doors are screens of the
same kind: joining by invite and the welcome after it, asking to join and waiting, the terms gate, a reset link and a friend link.
`Doors` sends what they send, an invite's or reset link's secret in the `Gom-Link` header as the pages do (INV-14). `DoorLink` reads
the three kinds of link, only of the build's own server, and the activity keeps the link until its screen is done with (ACC-38). The
terms' words and version are the server's (`/api/client`), so an acceptance names the words that were shown (TRM-5). `android/app/` is the app around them.

A chat's information (`ChatInfo`) also holds its pins (`PinBar.kt`, under the header too), its lists of pictures and files
(`ChatMedia.kt`, `thread/Media.kt`; held in memory, asked again when something new is said), its colours and background
(`LookSheet.kt`, which the thread is drawn in) and a group's report. A picked profile, cover or group picture is placed under
its window (`Cropping.kt`, the arithmetic in `Crop.kt`, the pages' own) and the part chosen goes in the upload's address, so
the server cuts the original.

**Passing on and moving pictures.** `core/thread/Forward.kt` passes a message on as the pages do: the server copies its
pictures and files for each chosen chat, then the message and the note go through the outbox, and one refused for good is taken
out and named with why (MSG-49). Where a file is sealed, or the chat it goes to is encrypted, the server cannot copy it: the app
fetches it, opens it and sends it up again as one picked for that chat (E2E-97). Out of an encrypted chat, the chosen chats that
are not encrypted are named and asked about before anything goes (E2E-76). A moving picture's small version is still; the whole one is fetched into memory only once it is to
move (MED-8, MED-42). Pasted and keyboard-given pictures join the tray as picked ones do (MED-22). The chat list offers
notifications once per device and again for a lost registration (`PushOffer`, NOT-1).

**Notifications** (`android/notices/`, needing no Node). `Notices` makes the notification from
a push, `NoticeActions` answers its buttons and `Registration` holds the FCM address; each app gives them a `NoticeHost` (its
requests, what a tap starts, the icon's colour) and its own reply. The app keeps a reply with the unsent messages first, so it goes when the app is next in front (NOT-24), and
offers Reply only at the level "words" for a chat whose words are not hidden (NOT-25), which it asks the chat list for. A tap
opens the activity with the path the server named. The screens reach the phone through `PhoneNotices` (`android/core/src/main/kotlin/io/github/quaint666/gom/core/notify/`), so the
core knows nothing of Firebase; Settings' part is `NotificationsSettings.kt`.

**Calls** (`android/calls/`, needing no Node): the code of section 4's call components. The app gives it its requests (`CallService.http`); a ring or an end comes in by `CallService.push`,
and "the chat" opens as a tapped notification does (`Notices.host`). The screens reach it through `PhoneCalls`
(`android/core/src/main/kotlin/io/github/quaint666/gom/core/calls/`), so the core knows nothing of WebRTC: the call button shows
only for a friend (CAL-39), `CallActivity.calling` asks for the microphone before it dials, and a call whose screen is away has a
bar above every screen (CAL-40). The call's words and the "keep Gom ringing" dialogs follow the phone's language, not the
person's choice.

**Contacts and cards** (`core/contacts/`, `screens/Contact*.kt`). `ContactsApi` sends what the pages send; `ContactsHolder` keeps
the friend lists as last read and reads them again after each act, on the socket's `friends` frame and on every connect, which is
also how a new request or friend is noticed (FRD-10). The groups and "last talked with" come from the chat list already held. A
person's card, a request's card and the report sheet are sheets over whatever screen is up.

**The phone's copies** (`LocalCopies`, SQLite in the folder that is never backed up). Messages are kept as the server holds
them, by the events of each chat, with the number of the last one taken; an encrypted message stays encrypted, and there is no way
to put its words here. A message taken back, removed or run out keeps only who and when, and its words also leave the quotes of it;
deleted content is overwritten in the file and no write-ahead log keeps old pages. Sign-out and a session the person ended remove
everything; another person signing in does too.

**The chat list** (`core/chats/`, `screens/ChatListScreen.kt`). `ChatList` holds the rows of `GET /api/conversations` as the server wrote them: first the ones `LocalCopies` kept, then the server's, so the list is on screen with no connection (the screen says there is none). The kept rows carry no words for a chat whose words are hidden or whose messages disappear. A lazy list draws only the rows in view; a chat that moves up does not take along a person reading further down. A row's menu (held finger or right click) offers only what the app can do; each choice is a request, after which the list is read again. The search looks through chat names and friends on the phone, never messages. People's pictures are held in memory only. A conversation's header opens its information (`screens/ChatInfo.kt`, what it asks in `core/groups/`): for a group the members, roles, requests and leaving, each a request after which the list and the members are read again; the socket's `conversations` frame reads them again for what others did, and a chat that leaves the list closes with whatever is over it. A new group (`NewGroupScreen.kt`) is begun from a friend's chat. A tap on a member opens their card; "⋯" holds what a leader or deputy may do. A plain member sees what they asked to add (`GET …/requests?mine=true`, their own only) and can take it back.

**Gom out of reach.** With nothing kept to show, `CannotReachScreen` says whether the phone has no network or Gom gave no answer, and asks again after `RETRY_STEPS` (`:net`, also the released app's), at once on a tap or a returning network, never while the app is not in front.

**Pictures in the app** (unencrypted chats). A message's pictures take their place from the size the server says, then load into
memory only (`AttachmentPictures`): nothing received is written to the phone unless the person saves it, into `Pictures/Gom`.
The viewer (`PictureViewer`) steps through the pictures of the messages loaded in the conversation. A profile, cover or group picture opens alone in `LargeViewer`, with the same zoom (`Zoom.kt`); a moving profile picture moves in the round ones too, unless the phone's animations are off. A picture picked with
Android's photo picker is copied into a private folder that is never backed up (`Tray`, `android/core/src/main/kotlin/io/github/quaint666/gom/core/send/`; a HEIC, AVIF or TIFF is
drawn again as a JPEG first) and goes up two at a time by a job of Android's `JobScheduler` (`UploadJob`), which carries on
after the app is left and is run again when the server was not reached. Once all are up, Send puts them in the outbox with the
words, and the message names its uploads.

**Video in the app** ( `android/core/src/main/kotlin/io/github/quaint666/gom/core/video/`). A picked video is
copied whole into the tray and made ready by the upload job, one at a time, before it goes up (`VideoMaker`): planned by its
length as the pages plan it (`VideoPlan.kt`), then decoded, drawn smaller with OpenGL and encoded again with Android's own codecs
(`AndroidVideoCodec`; AAC sound is copied as it is). Where the phone cannot, the original goes if it fits, one that is not an MP4
only as a copy in a new MP4. Whatever goes is cleaned of location and times on the phone (`Mp4Clean.kt`, the pages' vectors). A
still picture follows the upload. In a message a video is its still picture with its length; it plays full screen in the viewer
(`screens/VideoPage.kt`, Android's `MediaPlayer`), held in memory only (`StreamedVideo`): a plain one asked a piece at a time,
a sealed one whole.

**Files and voice messages in the app** (unencrypted chats). "+" offers Android's photo picker or its file picker; a file waits
in the same tray. A received file is a card (`android/core/src/main/kotlin/io/github/quaint666/gom/core/screens/FileRows.kt`) and is written to the phone only when saved, streamed into a
`Gom` folder chosen by its type (`screens/Saving.kt`); an app file is asked about first. A sound plays through one player for the
whole app (`android/core/src/main/kotlin/io/github/quaint666/gom/core/sound/Player.kt`), from memory, and pauses when a call rings, another app takes the sound or headphones come out
(`SoundFocus`). A voice message is recorded as the same 16 kHz WAV the pages make, into a private folder (`Voice`); leaving the
screen or the app, or a call, stops the microphone and keeps it. Its Send puts it in the tray, and the chats' screen moves it to
the outbox once it is up, without waiting for the words being typed.

**Stickers in the app** (unencrypted chats; `android/core/src/main/kotlin/io/github/quaint666/gom/core/stickers/`,
`android/core/src/main/kotlin/io/github/quaint666/gom/core/screens/StickerPanel.kt` and `PackSheet.kt`). Gom's own are
the pages' SVG files, drawn as WebP (384 px) into the app's assets by its build (`src/Gom.Web/kotlin/stickers.mjs`, with sharp; the
pictures are not committed), so the app needs no SVG library and they need no connection. Anyone else's picture (WebP or GIF) is asked of the server and kept in private storage that is never backed
up, so that one once shown still draws with no connection; once a run the app asks again, and drops one whose pack was removed.
What was used lately is a small file beside it. Both go at sign-out. `screens/MyStickers.kt` is "My stickers": packs are made and
changed there as on the web, the picture sent as picked for the server to make; it opens from Settings, and over a conversation
from the panel's gear, a pack's "Edit" or a sent sticker of one's own.

**Live delivery in the app** (`core/live/`). `Live` holds the socket while the app is in front and closes it on leaving; it replaces it after a minute of silence or on another network, tries again after 1, 2, 4 … 30 seconds, and stops for good on 4401 or 4426. On every connect the list is asked for again, and `CatchUp` asks, one chat at a time, for what the phone's copies of messages have missed; an event that skips a number is not kept but asked for. Events that arrive while the list is being fetched are laid over the answer, so an older answer cannot undo them.

**The shared Kotlin** (`android/shared/`). The app has no page to take words, colours
and lists from, so the build writes them as Kotlin from the pages' own sources: `src/Gom.Web/kotlin/` reads `Styles/00-tokens.css`
(every colour in light, dark and pure black, and which dark ones the depth slider mixes) and the modules that hold the colour pairs,
backgrounds, emoji and stickers. Nothing generated is committed. It reads only the forms the stylesheet uses; anything else stops
the build. `Tone.kt` works out a colour at run time, as the browser does. Limits and whatever the server's configuration decides are
never generated: a client asks the server.

The words come from `strings/vi.ts` and `en.ts`, read as a TypeScript syntax tree: an interface `Words` with an object for each
language (the account's language, not the phone's, chooses, so they are not Android resources). A text is a value and a function is
a function. A function may be only one expression: a text or template, a parameter, `?:`, `??`, `===`, `<`, `>`, `+` and `/` of
numbers, a helper of the same file, `String()` and `.trim()`. Anything else stops the build, so a new form is taught to the
generator before it can reach the app. The build also runs the TypeScript with sample arguments and writes Kotlin unit tests that
expect the same outputs.
Words only the app shows are in `strings/app.ts`, which no page loads; the generator puts them into the sections of the same name.

The app's requests are those of any client: it sends the server's own `Origin` and holds the two cookies, and the Origin
check has no exemption for it (`tests/Gom.Tests/AppRequestTests.cs`). The public pages it draws itself (PLT-56); where a server does not give their words they
are in a web view with no bridge, where the help page also knows the app by its user agent, and `?lang=vi|en` on the privacy, terms, account-deletion, help and what's new pages names the
person's language there (`say.ts`); a choice made on the page itself takes the name out of the address again.

## 5. Six journeys

### 5.1 Sending a message

```mermaid
sequenceDiagram
    autonumber
    participant P as Sender's page
    participant S as Server (Messages)
    participant D as PostgreSQL
    participant L as Live delivery
    participant O as Other members' pages
    participant Q as Push queue
    P->>S: POST /api/conversations/{id}/messages {clientId, body}
    S->>D: membership, already stored for (sender, clientId)?
    alt already stored
        S-->>P: the stored message
    else new
        S->>D: BEGIN
        S->>D: UPDATE conversations SET last_seq = last_seq + 1 RETURNING last_seq
        S->>D: INSERT message and event, take uploads, move own read position
        alt another copy won the race
            S->>D: ROLLBACK (the number goes back)
            S-->>P: the winner's stored message
        else
            S->>D: COMMIT
            S->>L: PublishAsync (membership read now)
            L-->>O: event frame, queued (never waits)
            S->>Q: enqueue notification job
            S-->>P: 200 with the message
        end
    end
```

Where: `Chat/MessageEndpoints.cs`, `Send`. In words:
1. The page sends the words with a `clientId` it made up. If the network fails it sends the same message again with the same
   id, from the outbox in the browser's local storage (`Scripts/typed.ts`, `gom-outbox:{gomId}`), which
   every page of theirs shares and changes one message at a time; it goes once the server is heard to have it.
   Signing out removes it and the drafts; a session ended any other way keeps them (ACC-27). A draft
   lasts as long as its tab, except in the Linux app, which keeps it over a restart (PLT-45).
2. The server first looks for a stored message with that sender and id, and answers with it if it exists; a copy that loses a
   race hits the unique `(sender_id, client_id)`, rolls its number back, and answers with the winner's.
3. In one transaction it takes the next number (`UPDATE … RETURNING`, which also locks the conversation row, so two sends queue
   and the numbers follow commit order), inserts the message and its event, takes the uploads named, and moves the sender's
   read position.
4. Only after COMMIT does it tell anyone: the live frame to each member's open sockets, the notification job, and the answer.
   If live delivery or the queue fails, the message is still there: devices find it from their cursor.

### 5.2 Staying in step: the socket

```mermaid
sequenceDiagram
    autonumber
    participant P as Page
    participant S as /ws endpoint
    participant C as Connection (queue and writer)
    participant D as PostgreSQL
    P->>S: GET /ws, or CONNECT over HTTP/2 (cookie, Origin, ?page=version)
    S->>S: session live? Origin ours? page too old?
    S->>C: new connection, add to the registry
    S-->>P: ready {version}
    P->>S: sync {conversation, after: cursor}
    S->>D: membership, events after max(cursor, joined_seq), up to 200
    S-->>P: events {events, hasMore}
    Note over S,C: a new message elsewhere: LiveDelivery queues an event frame
    C-->>P: event frame
    alt the client falls behind (queue of 64 full, or a send over 10 s)
        C-->>P: close 1013
        P->>S: reconnect with backoff, sync from its cursor
    else session ended (sign-out, reset, lock)
        C-->>P: close 4401
        P->>P: go to sign-in
    else page too old
        S-->>P: close 4426
        P->>P: reload
    end
```

Where: `Chat/Live/SocketEndpoint.cs`, `Connection.cs`, `LiveDelivery.cs`, `ConnectionRegistry.cs`; the page side is in
`Scripts/chat/live.ts`.
- A browser that speaks HTTP/2 to Gom itself opens the socket with CONNECT (RFC 8441), so `/ws` takes both; a proxy that
  speaks HTTP/1.1 to Gom only ever sends GET. The Origin check covers both (`OriginCheck.cs`).
- The socket carries news to the device; it is not how a device sends (section 7.2). Besides `sync` it takes only `typing`,
  a hint that is dropped, never queued against the client, when the pace is over.
- Taking a message back (its sender) and removing it (a group's leader, or the owner in a group they are in) are one step
  (`MessageActions.TakeBack`): the words, sticker, pin and files go and a "deleted" event takes the next number. A removed one
  keeps who did it (`messages.removed_by`), so every page says "removed" rather than "taken back", and `moderation_actions`
  records who, when, whose and which chat, never the words.
- A **report** (`Social/Reports.cs`) goes to the owner and no one else. The server copies what the reporter can see at that
  moment (the message and the 5 before it, never the files) into `reports`, so it stands if the words are later taken back; a
  report of a person or a group copies nothing. Closing deletes it, and `ReportJanitor` deletes it after 180 days. The owner
  removes a reported message from the report itself, without being in that chat. The report sheet and the owner's list are in
  `legal.js`, fetched when first opened, not in `main.js`.
- **Terms** (`Auth/Terms.cs`): joining and asking to join need two ticks, and the account keeps the version and the times.
  Someone from before is asked by the page: `GET /api/me` says `termsNeeded` and `legal.js` lays a dialog over whatever is
  open. The API does not block them, so no client from before breaks. `/terms` and `/delete-account` are public pages.
  Every acceptance, a join's too, names the version that was shown; another one, or none, is refused with "update_required",
  so a page left open across a change of the words reloads instead of recording words nobody saw.
- **A client without a page** (`ClientFacts.cs`): `GET /api/client` gives anyone what a page reads from its HTML: the same
  `data-limits` text, the release, the lowest Android app release served, the source address, the reactions, and the terms'
  version with the gate's words in both languages, and, for the Linux app's own copy of the pages, the lowest Linux release
  served, the operator, the proxy, the backup days and the Android app's package. The web build writes those words from the pages' TypeScript to
  `terms-words.json` (`Scripts/legal/gatewords.ts`), which the server reads at start, so it does not start without a
  web build. So a change of the terms needs no app update, and nothing about a person is in the answer.
- **The public pages' words** (`PageWords.cs`): the web build also writes the words of the privacy, terms, account-deletion,
  help and what's-new pages as data (`src/Gom.Web/Scripts/legal/pagedata.ts`, into `page-words.json`), with `{name}` where the server
  decides. `GET /api/pages/{language}` gives them to anyone, filled in once at start-up from the same limits and settings the
  pages get, so the Android app can draw these pages itself.
- **Old apps** (`AppReleases.cs`): the Android app names its release (`Gom-App-Version`, `/ws?app=`), and one older than
  `LowestServed` (`minApp`, now 0.0.0, so none) gets 409 `app_update_required`, or 4426 on the socket; `GET /api/client` and
  signing out still answer. The Linux app has a minimum of its own (`LowestLinuxServed`), named in `Gom-Linux-Version` on
  requests and the socket. Naming nothing is let through, so this is no security control. The web-view app names nothing, so
  only its page can stop it: it compares the release in the app's `hello` with `minApp` from `data-limits` and shows the update
  screen instead of Gom (`Scripts/appupdate.tsx`), with a link to the Google Play page of `AppLinks:AndroidPackage`. It waits
  at most 2 s for the `hello` before it opens Gom anyway.
- **Pages the Linux app carries** (`Scripts/bundled.ts`): the same scripts, marked `data-bundled`. They register no service
  worker, watch for no new version and send no page version; they do the server's signed-out redirect themselves; and a refusal as
  too old shows the update screen (`appupdate.tsx`) with a link to the package page. A browser's page is unchanged.
- **What an app may rely on** (`tests/contract/`): for each app release still served, what it sends and what it was answered.
  A test sends those requests again and fails when a recorded field is gone, is null or has another type. It covers what the
  recorded conversation touches: an address the app starts to use is added there.
- A device's **cursor** is the last step of the stream it knows. A recall or an edit takes a number but adds no message, so the
  cursor counts steps, not messages. When the server stops it closes every socket with 1012 ("restarting") before it waits for
  requests to finish, so a page reconnects and shows its bar at once and not 30 seconds later (`ConnectionRegistry.CloseAll`).
  Anything a device missed, whether while offline, after a 1013, or across a server restart,
  comes back with one `sync`, up to 200 events a page. The page syncs the open thread at once and the other loaded ones when next
  opened.
- A device says what it has received (`POST …/delivered`): an open page for what arrives or what its list shows, the service
  worker for a notification. Others see it as `delivered` frames and in the answer of `…/reads`, whatever the read receipts switch.
- A message counts as read when its conversation is open, the window in front and the newest message on screen. The server then
  tells the reader's own other devices (`readMine`), which drop the badge and the notification; a send does the same, since
  a reply from a notification sends no mark of its own. The service worker keeps no notification for the conversation on the
  focused window.
- A client that cannot keep up is closed, never waited for. The queue is bounded and each socket has its own writer, so one slow
  phone cannot hold up a send or another person's delivery.
- Each `sync` costs a few queries, so a socket may only ask in a burst of 10 and then 2 a second; one that keeps ignoring
  `slow_down` is closed (1013). The heartbeat is a small JSON frame every 25 seconds, so any idle timer on the way sees data.
- Every five minutes the server checks the socket's session is still live and closes the socket with 4401 if it is not.
- A `sync` the server cannot answer (the database is away) closes the socket with 1013, so the page comes back slowly and asks
  again from its cursor.

### 5.3 A notification

```mermaid
sequenceDiagram
    autonumber
    participant Q as Push queue
    participant N as PushSender
    participant D as PostgreSQL
    participant WP as Browser push service
    participant F as FCM
    participant SW as Service worker
    participant A as Android app
    participant V as Server (/api/push/notice)
    Q->>N: job (message id, sender, kind, snippet)
    Note over N: sends to different devices side by side, to one device in order
    N->>D: who is told: members except the writer, not muted, joined before it, live session
    N->>F: data-only push {message, conversation, id} to each app (high priority)
    F-->>A: wakes it
    A->>V: GET /api/push/notice, with the app's session
    V-->>A: the words
    A->>A: builds the notification at the device's own level
    N->>WP: encrypted Web Push to each browser device (RFC 8291, VAPID)
    WP-->>SW: delivers
    SW->>SW: shows one notification per conversation
    Note over N: held 5 s for a person with a page open, dropped if read. A later read is pushed to apps woken for the chat
    Note over SW,A: a chat read elsewhere is closed when this device next connects (a recall or an added mention stays)
```

Where: `Push/PushQueue.cs`, `Push/PushSender.cs`, `Push/WebPushCrypto.cs`, `Push/Fcm.cs`, `wwwroot/sw.js`,
and in the app `PushService.kt` and `Notices.kt`.
- The job goes on the queue after the commit; the sender works through it off the request path, one job at a time.
- A friend request, or its acceptance, is a job of its own (no conversation): the person told hears it on every device, at their
  level ("nothing" names nobody), muted chats having nothing to do with it; a tap opens Contacts. The app asks `GET /api/push/notice?friend=request|accepted` for the words.
- Nobody is told of a message by someone they blocked (their browsers and apps; the desktop app's page leaves it out
  itself). The message stays in the group.
- A member who muted the conversation is not told, except for a message that names them (`@name`); `@all` never rings
  through a mute.
- An encrypted message's push carries no words (E2E-42). For a browser that may show them (level "words", words not hidden) it says so,
  and the service worker reads the message and the chat's people with the session and opens it with the content key and pinned keys
  already in IndexedDB (`Scripts/e2e/notice.ts`, built as `notice.js`; the checks are the page's, `Scripts/e2e/opening.ts`). It carries
  no MLS and writes nothing, so what needs catching up says "Tin nhắn mới", as does no answer in 5 s. Pushes of one conversation are
  shown in turn, so a recall is not overtaken by the words. The native app opens them itself (`notify/SealedNotice.kt`); the web-view app does not.
- The Linux app gets no push. Its page announces what it hears on its socket; for the owner's news (a request to join, a
  contact message) the server sends the owner's pages a frame with nothing in it, and the page asks (`chat/ownernews.ts`).
- A disappearing message's notification is taken down by the Android app when its time runs out (NOT-20): the words it
  fetches come with the seconds left, and it keeps a deadline for each line (`Expiry.kt`). `setTimeoutAfter` takes a whole
  notification down; a line among others is taken out by an inexact alarm, so it may stay some minutes on a sleeping phone.
  Every message notification gets a time, far off when a line stays, because before Android 15 an earlier alarm outlives
  an update that sets none **[read in Android's `NotificationManagerService`, not tried on a phone]**. **Not covered:** a
  browser's and the Linux app's notifications stay after the deadline; deleting a message for yourself leaves its
  notification; and a recall by a person you blocked is not pushed to you, so its notification stays.
- A device registered for FCM has its Web Push stopped for that session, so nothing arrives twice (`voice-calls.md`, 44).
- A device whose push service says it is gone (404, 410) is forgotten. Any other failure is logged and that notification is
  lost. **Nothing is retried**, and a full queue drops the notification, never the send (section 7.15).

### 5.4 A voice call

```mermaid
sequenceDiagram
    autonumber
    participant A as Caller's device
    participant S as Server (Calls)
    participant R as CallRelay (memory)
    participant T as Cloudflare TURN
    participant B as Callee's device
    participant F as FCM
    A->>S: POST /api/calls/relay
    S->>T: issue a login (3 hours, tagged with a keyed hash)
    S-->>A: ICE servers
    A->>S: POST /api/calls {conversation, offer (sdp), version}
    S->>S: friends? not blocked? callee reachable? one call each? rate limit
    S->>R: keep the offer (memory only)
    S->>B: socket frame: incoming (to pages that take calls, again to one that connects while it rings)
    S->>F: ring, if apps take calls (expires with the ring)
    B->>S: GET /api/calls/{id} (carries the offer)
    B->>S: POST /api/calls/relay, then POST /api/calls/{id}/accept {answer}
    S->>A: socket frame: accepted {answer}
    S->>B: the callee's other devices: answered elsewhere (socket, FCM)
    A-->>B: audio, WebRTC (direct, or through TURN)
    loop every 30 s
        A->>S: POST /api/calls/{id}/alive
        B->>S: POST /api/calls/{id}/alive
    end
    A->>S: POST /api/calls/{id}/hangup
    S->>B: socket frame: ended, FCM stops a phone still ringing
```

An offer or answer is taken only if it describes one sound stream and at most two video streams (a camera and a shared screen),
as the call allows (SEC-12), checked by the server and again by the
Android app before its WebRTC reads it: the app's WebRTC build lags Chrome's fixes, and has no browser sandbox around it.

Where: `Chat/CallEndpoints.cs`, `CallRecords.cs`, `CallRelay.cs`, `CallSweeper.cs`, `Chat/Turn.cs`, `Push/CallPusher.cs`, `Scripts/calls/`,
`android/calls/`.
- Every step is a REST request (the same rule as sending), and reaches the other side as a socket frame. The server decides
  which answer wins. Each offer and answer carries all its addresses (no trickle ICE), so a device gets its relay login before it
  builds either.
- The offer and answer are kept in memory only and forgotten when the call ends. What is stored is a row saying who called,
  when, how long and how it ended; no audio and no quality figures.
- A call ends by itself when it rings out (45 s), when a side is silent for 90 s, or when it may no longer go on (an unfriend, a
  block, a lock, a deleted account, a signed-out device). A server restart fails a call that is still ringing; a connected call
  carries on phone to phone.
- A network change (Wi-Fi to mobile) restarts the connection; a long call gets a fresh relay login near the 3-hour mark.

### 5.5 Keys: the first time, and a new device

Only where encryption is switched on. Before the chat page loads, `Scripts/keys-gate.tsx` asks what this browser holds; the crypto
and IndexedDB are in `Scripts/keys/`, built as `keys.js`.

Where this browser's keys are whole, the chat page loads first and the questions below run behind it; an answer that does not bear
them out, or a device that had to be joined, loads Chats anew (E2E-124).

```mermaid
sequenceDiagram
    autonumber
    participant P as Page
    participant B as Browser storage
    participant S as Server (Keys)
    P->>B: this person's keys?
    P->>S: GET /api/keys?device=
    alt no keys anywhere
        P->>P: make the keys and a recovery key, shown once
        P->>P: the person types its last 4 characters
        P->>B: keys, and the request as it will be sent
        P->>S: PUT /api/keys (public keys, sealed backup)
    else keys exist, none here
        P->>P: the person types the recovery key, which opens the backup
        P->>B: keys
        P->>S: PUT /api/keys/devices/{id} (certificate)
    end
```

The recovery key, the backup key and the private keys never leave the browser. A lost answer to the first request is sent again byte for
byte, as sealing a second time would differ. `api.ts` holds back any password field that holds a recovery key as Gom writes it.

**Linking by QR code** (the other way to get the keys; `encryption.md` §5). `link.js` (HPKE and QR libraries) is loaded only for it.
A computer only shows a code and a phone or tablet scans (`computer.ts`), so who shows it depends on who has the keys. When the new
device shows it:

```mermaid
sequenceDiagram
    autonumber
    participant N as New device
    participant S as Server
    participant K as Device with the keys
    N->>S: POST /api/keys/link (nothing but the session)
    N->>N: code = request id + one-time X25519 public key
    N-->>K: shown on screen, scanned by camera
    K->>S: GET /api/keys/link/{id}/device (its name, to confirm)
    K->>S: PUT /api/keys/link/{id} (account and backup keys, sealed to the scanned key)
    N->>S: GET /api/keys/link/{id}, every 2 s: the sealed keys, once
    N->>N: open, check against the account key and backup the server holds
    N->>S: PUT /api/keys/devices/{id} (certificate)
```

When the computer with the keys shows it, both directions of the exchange are stamped with the code's secret (`link/stamp.ts`,
`KeyFlows.kt`), which the server never sees:

```mermaid
sequenceDiagram
    autonumber
    participant K as Computer with the keys
    participant S as Server
    participant N as New phone
    K->>S: POST /api/keys/link
    K->>K: code = request id + one-time secret
    K-->>N: shown on screen, scanned by camera
    N->>S: PUT /api/keys/link/{id}/ask (one-time public key, stamped)
    K->>S: GET /api/keys/link/{id}/ask, every 2 s: the ask and the phone's name
    K->>K: check the stamp, then the person confirms
    K->>S: PUT /api/keys/link/{id} (keys sealed to that public key, stamped)
    N->>S: GET /api/keys/link/{id}, every 2 s: the sealed keys, once
    N->>N: check the stamp, open, check as above
```

Requests are held in memory (`Keys/LinkRequests.cs`): one per session, 2 minutes, one answer. A restart drops them. In a browser the camera is
reached only from Settings › Encryption and, on a phone or tablet, from the screen that asks for the recovery key
(`view/scanner.tsx`, `link/camera.ts`); it is read in the page four times a second and stops once a code is read or the picture is
off screen. The Android app reads a code with its own camera screen.

The question for the recovery key can be put off (a flag in `localStorage`; Chats then carries a bar back to it). Keys the server no
longer matches are marked aside, not deleted, until new ones are in place; only a removed device wipes them, and a browser keeps one
person's keys. A start-over names the account key it replaces, so of two only one wins, and a key the person saved that was not
taken is said on screen until acknowledged.

### 5.6 Joining an audio room

A group's rooms have no media server: everyone inside connects to everyone else, which is why a room has a small fixed limit. The
server keeps who is in which room in the database (`room_parties`), passes offers and answers on without keeping them, and says
who is sharing a screen.

```mermaid
sequenceDiagram
    autonumber
    participant N as Newcomer
    participant S as Server (Rooms)
    participant I as Each person inside
    N->>S: POST /api/rooms/{id}/join
    S->>S: member? not in a call? room not full? (leaves any other room)
    S-->>N: who is inside, ICE servers
    S->>I: the group's rooms changed
    loop for each person inside
        N->>S: POST /api/rooms/{id}/signal {to, type: offer, sdp}
        S->>I: socket frame: signal
        I->>S: POST /api/rooms/{id}/signal {to, type: answer, sdp}
        S->>N: socket frame: signal
        N-->>I: audio, WebRTC (direct, or through TURN)
    end
    N->>S: POST /api/rooms/{id}/alive, while inside
    N->>S: POST /api/rooms/{id}/leave
```

Where either of two people has blocked the other, the server passes on only the relay addresses of their offers and answers, so
neither learns the other's, whatever a page does; only the one who blocked is told who it is. The first person in writes a line in
the group's chat, which notifies the others unless the room was announced shortly before. Where: `Social/RoomEndpoints.cs`, `Social/Rooms.cs`, `Scripts/rooms/`, `android/calls/`.

## 6. Where it runs

```mermaid
flowchart LR
    subgraph device ["A member's device [Browser or the Android app]"]
        clientapp["<b>Pages and app</b><br/>[Container: TypeScript, Kotlin]"]:::container
    end
    subgraph host ["The host"]
        direction LR
        subgraph proxy ["Reverse proxies [one or more: ForwardedHeaders__Hops says how many]"]
            proxyc["<b>TLS and request limits</b><br/>[a proxy in front,<br/>not part of this repository]"]:::ext
        end
        subgraph container ["Container: the Gom image [Alpine, .NET 10, port 8080]"]
            serverc["<b>Server</b><br/>[Container: ASP.NET Core 10]"]:::container
        end
        subgraph pg ["PostgreSQL 19 [its own instance]"]
            dbc[("<b>Database</b><br/>[migrations from<br/>the bundle]")]:::container
        end
        subgraph vol ["A persistent volume"]
            filesc[("<b>Uploads</b><br/>[Uploads__Path]")]:::container
        end
    end
    clientapp -->|"HTTPS, wss"| proxyc
    proxyc -->|"HTTP, X-Forwarded-For and -Proto"| serverc
    serverc -->|"SQL, at most 30 connections"| dbc
    serverc -->|"Disk"| filesc
    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef ext fill:#999,stroke:#6b6b6b,color:#fff
    classDef container fill:#438dd5,stroke:#2e6295,color:#fff
    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000
```

- **Metrics** (`Telemetry.cs`), when `Metrics__Port` is set: Prometheus text at `/metrics` on that port alone, by OpenTelemetry
  (`docs/configuration.md`). The start line of the log names the release and the commit.
- **One image** built from the `Dockerfile` holds the site and a migration bundle (`/app/efbundle`), which is run before each
  start: the app does not migrate itself. The image has no SDK, no Node and no source. Base images are pinned by tag and digest.
- **When the server is away**, what the person meets is the proxy's. With a Cloudflare tunnel down it answers 530, with the app down the proxy
  answers 502; both arrive as ordinary responses, not as a network failure, so each client treats 502, 503, 504 and 530 as "away" itself (the
  service worker, the Linux app, the Android app); the service worker asks once more after 0.4 s for a page that failed or was answered "away" before it shows the "no connection" page, so one dropped request is not seen, and that page says in the console why it was shown. A first visit with no page cached yet gets the proxy's own page: nothing of Gom's can show
  before something of Gom's has loaded.
- **CI** (`.github/workflows/`): `tests` runs the TypeScript check, the page tests (again in three real browsers for what needs a layout), the bundle and `dotnet test` against
  PostgreSQL 19; `safari` runs the site on a macOS runner (PostgreSQL from Homebrew, https by a certificate authority made for the run) and drives real Safari,
  on macOS and on an iPhone simulator, through sign-in, live messages, pictures and encryption (`.github/safari/`), when web or server files change;
  `images` builds the image, runs the bundle twice against a throwaway database, checks that the site refuses to
  start with no connection string, smoke-tests a page, sign-in and a WebSocket, checks that the version production runs keeps
  working on the new database (below), scans the image, and pushes it from `main` only; `android`
  lints, unit-tests and builds both flavours' debug builds with no secrets; `core` lints, tests and builds the app's core, on this machine and on an emulator; `mls` runs the MLS library's Rust tests, builds it for arm64, 32-bit ARM and x86_64,
  runs its Kotlin tests on an emulator with 16 KB pages and checks the alignment; `shared` writes the shared Kotlin, then lints, tests
  and compiles it; `desktop` type-checks and tests the Linux app under a virtual
  display, builds its deb and rpm, installs each in clean Debian, Ubuntu and Fedora containers and the AUR package in Arch, and attaches them to a
  published release; `repo` publishes the Linux package repository after the owner approves it; `codeql` scans. Dependabot proposes updates weekly. A pull request cannot merge into `main` until the
  `test` job of `tests` passes.
- **The upgrade check** (`.github/upgrade-test.sh`, OPS-10): on one throwaway database, the production version's bundle and site,
  with some data; this build's bundle and site, writing and deleting; then the production bundle and site again, which read,
  write and delete. `PROD_TAG` and `PROD_APP_DIGEST` say what production runs, and the check fails without them. It drives
  sign-in, a page, the WebSocket, messages, requests to join, joining by an invite, a group with a file and a reaction, and a
  notification subscription, so a change that breaks something else for the previous
  version is not caught. To run it again for an image already published, start `images` by hand with its tag. A second script
  (`.github/upgrade-encryption-test.sh`, on a database of its own) switches encryption on after the upgrade, stores keys and
  encrypted messages, and compares them row by row over a restart, a rollback and the upgrade again.
- **The image scan** (Trivy, pinned by version and digest in `.github/pins/Dockerfile`) stops the build on a HIGH or CRITICAL
  finding that has a fix, so a newly published one can stop a build that changed no code. Fix it where possible; otherwise add it
  to `.trivyignore.yaml` with a statement and an `expired_at` date, after which it stops the build again. The `scan`
  workflow builds and scans `main` every week, so a new finding is seen before a release needs to go out, and scans the image
  production runs (`PROD_TAG`), since a rebuild installs newer system packages than that image holds.
- **Everything environment-specific is configuration** (`docs/configuration.md`, `docs/operations.md`): the connection string,
  allowed origins, the uploads path, push and call keys, limits. The repository is public and holds none of it.

## 7. Why this and not that

Each item says what was chosen, what it was chosen over where that is known, the reason, and what it costs in this project.

### 7.1 Raw WebSockets, not SignalR
Chosen: ASP.NET Core with raw WebSockets (`Chat/Live/`, about 700 lines). Why (decision of 2026-11-24, and H): raw control over
the socket and understanding the protocol, which was part of the goal; same stack as Peekbox. Costs: the queue, the writer, the
heartbeat, the close codes and the catch-up are written here and maintained here.

### 7.2 Sends are REST, the socket only delivers
Chosen: a send is `POST /api/conversations/{id}/messages`; the socket pushes events and answers `sync`. Why (decision of
2026-11-24): a send is then one request with one answer whether or not a socket is open, and H's rule is REST unless something
needs more.
Elsewhere the usual shape differs: many chat designs send over the socket with an HTTP fallback, and then need their own
acknowledgement frame, since a socket send has no built-in answer (sources: [websocket.org's chat guide](https://websocket.org/guides/use-cases/chat/),
[Stream's chat architecture](https://getstream.io/blog/chat-application-architecture/); blog posts, not specifications).
Costs: two channels; a device that misses a frame repairs it with `sync`.

### 7.3 One counter per conversation, not a global sequence
Chosen: each conversation has `last_seq`, bumped by `UPDATE … RETURNING` in the same transaction as the insert. Why (decision
of 2026-11-24): order comes from a row that is locked by the update, so commit order cannot differ from sequence order, and a
device's cursor is one number per conversation. Costs: sends to one conversation queue behind its row lock, and a long
operation that takes the same lock (a trim, a disband) can stall them (the 2026-11-28 decision on the connection limit records
sends piling up behind a long trim).

### 7.4 Idempotent sends by client id
Chosen: a unique `(sender_id, client_id)`; the first send wins and a retry gets the stored message back. Why (decisions of
2026-11-24): a failed send is retried with the same id, so a retry cannot duplicate it; the browser keeps unsent messages in its
local storage so a discarded tab loses nothing. Costs: a duplicate must roll its number back (or be found first), which the
send path does.

### 7.5 The database is the truth; live delivery is a convenience
A rule of the project (`CLAUDE.md`): acknowledge and fan out only after COMMIT; a duplicate send must not leave a gap. Live
delivery and push are best-effort and never fail a send. Cost: a device can be briefly behind, and catches up from its cursor.

### 7.6 Server-side sessions
Chosen: the cookie holds a random token and the database keeps only its hash (decision of 2026-11-24). Why: sign-out per
device, revocation, a person seeing and ending their own other sessions, and a re-check on the WebSocket upgrade and every
five minutes after. Costs: a database lookup on every authenticated request (which also slides the expiry, at most once an hour).

### 7.7 Our own users table, not ASP.NET Core Identity
Chosen: a `users` table and `PasswordHasher<T>` with PBKDF2-HMAC-SHA512 at 600,000 rounds (OWASP asks 220,000 for SHA-512;
600,000 is its figure for SHA-256; .NET's default is 100,000).
Why (decision of 2026-11-24): we do not use Identity's roles, email columns or UI. Passkeys may come later as an extra method;
the same decision records that .NET's built-in passkeys belong to full Identity, so adding them later would mean Identity or a
WebAuthn library. Sign-in is Gom ID plus password because relatives on old phones need something that works everywhere.

### 7.8 The cookie: `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, plus an Origin check
Why Lax (decision of 2026-11-24): Strict drops the cookie on a link opened from another site, which was tested in Chromium; the
Origin check on every state-changing request and on the socket upgrade covers what Lax allows. `__Host-` makes browsers insist
on `Secure`, `Path=/` and no `Domain`.

### 7.9 PostgreSQL
Chosen: PostgreSQL 19 (GA 19 November 2026), EF Core 10 with Npgsql. Why (H, 2026-12-01): a tried and true, reliable relational
database that H uses in other projects. The decision of 2026-11-24 adds that Peekbox staging already ran 19 and CI tested 19
from the first commit. LINQ is the default query style; interpolated SQL is used only for atomic steps like the counter bump.

### 7.10 One process on one node
Chosen: a single server process, no multi-node, no high availability. Why (decision of 2026-11-24): real use is under a hundred
people; 1,000 to 5,000 concurrent connections on one node is the learning challenge. Costs: a restart drops every socket (they
reconnect and sync) and fails a ringing call; the single database and uploads folder are the single point of failure, so
backups matter (`docs/operations.md`).

### 7.11 The browser: Preact, one bundle, several pages
Since 2026-12-17 every page is Preact 11 (`docs/decisions.md`; what the move found is in `docs/lessons.md`). Small pieces shared by the
pages are in `Scripts/view/`. The chat page keeps each part's state in a `createX(page)` under `Scripts/chat/` whose views the page draws
as one. Writing to anything it draws from (`Scripts/chat/store.ts` for the page's and each conversation's, `Scripts/view/held.ts` for a part's own)
has it drawn again, once, when the writing code is done; a part asks for a drawing only for what the page does not hold (the clock, the connection,
the words being typed), and draws at once only where it goes on to look at the page; Contacts, the owner's pages and My stickers keep shared state in signals. A message is replaced,
never edited. The text below is the first choice (2026-11-24, then with lit-html), kept for its reasons. Each message's row is a part of its own (`Scripts/view/kept.ts`), drawn again only when something it shows has changed. Where the conversation is scrolled to has one owner, `Scripts/chat/scroller.ts`: it moves the list only when the conversation, its newest message or a size changes, or when asked, so a drawing for any other reason does not interrupt a finger's fling.

Chosen first: TypeScript with lit-html, esbuild into one `main.js`, one shell HTML per route, tested with vitest and jsdom. Why
(decisions of 2026-11-24): the same stack as Bloomy and Peekbox; plain `tsc` output cannot resolve `import 'lit-html'` in a
browser without an import map, and one bundle is the smallest fix. Costs: the page code is large (the chat page was about 3,300 lines before the split of 2026-12-08;
most of it is now in the modules under `Scripts/chat/`, each a `createX(page)` with private state), and there is no framework to lean on.

The look (3.0.0) has one source: `Styles/00-tokens.css` holds every colour as a `light-dark()` pair, one block for each of the six
colour pairs (Ngọc, Lá, Trời, Mận, Nghệ, Son), a `--black-*` set for pure black and `--lift` for how deep dark is; the other stylesheets
use only those tokens, and `StyleRulesTests` fails on a colour, corner, text size or movement outside the rules. Why: so nobody can
make an unreadable combination, and a conversation's own pair (`data-palette` on its pane) takes a whole set at once
(`docs/redesign.md` section 2).

### 7.12 Pictures: re-encoded on the server, stored on our own disk, SkiaSharp
Why (decisions of 2026-11-24): uploads stay on our own disk behind a storage interface and are re-encoded server-side to strip
location and camera data (a measured 1.8 MB photo became 121 KB). SkiaSharp (MIT) was chosen over ImageSharp,
whose split licence needs a key at build time. Costs: the Alpine image needs `fontconfig` for SkiaSharp's native part, and
decoding is bounded by memory and pixel limits (a 48-megapixel photo once killed the container at 256 MB).

### 7.13 No link previews
They were built and removed (decision of 2026-11-24): off in every environment, and a worker that fetches arbitrary addresses was
the largest attack surface for a card nobody saw. A restricted version, only for a short list of addresses, was considered and
dropped (H, 2026-12-02).

### 7.14 Notifications: Web Push and Firebase Cloud Messaging
Chosen: Web Push (VAPID, RFC 8291) for browsers, FCM for the app. Why FCM (H, 2026-12-01): it is the reliable way to wake an
app that is not fully native. The record agrees: a web view has no Web Push (`voice-calls.md`, 43), and Google's own documents
say a high-priority FCM message is delivered at once and can wake a sleeping device, that Doze suspends network access so a
socket of our own would not stay alive, and that Google recommends FCM over a connection of our own ([FCM priority](https://firebase.google.com/docs/cloud-messaging/android-message-priority.md.txt),
[Doze](https://developer.android.com/training/monitoring-device-state/doze-standby)). The push carries only ids; the app
fetches the words with its session, so Google never sees them. Costs: FCM needs Google Play services on the phone **[inferred; not checked against the family's phones]**, and a
high-priority push that shows nothing can lower the app's priority (so a recall goes at normal priority). Alternatives such as
UnifiedPush were **not evaluated**.

### 7.15 A dropped notification is not retried
Chosen (H, 2026-12-01): keep it simple. Why: the message is already in the database and open devices have it (a comment in
`Push/PushQueue.cs`); nobody has reported a miss. The usual practice is different: Google advises retrying 503 and 500 with
exponential backoff and jitter, honouring `Retry-After`, and giving up when it is no longer timely ([FCM error codes](https://firebase.google.com/docs/cloud-messaging/error-codes),
[sending at scale](https://firebase.google.com/docs/cloud-messaging/scale-fcm)). Costs: a phone closed during a short FCM
failure sees the notification only when its person opens Gom. A ring is the exception: it is retried once while it still rings.
Upgrade path, if wanted: retry once on 429 or 5xx, as the ring does.

### 7.16 Voice calls: a native Android shell, not a web page, not a rewrite
The shell became a whole app of its own in 4.0.0 (encrypted chats and the move off the web view; `decisions.md`). The choice as made then:

Chosen (H, 2026-11-25): a small Kotlin app around the web view, with native calls. Why (`voice-calls.md`, section 1): a web page
cannot make calls work like a phone's (iOS mutes the microphone when the app leaves the screen; Android Chrome's microphone
stops about five seconds after the page goes to the background), and only native code the system trusts (Android's Telecom) is
exempt. Rejected there: a call inside the web view, a Trusted Web Activity, React Native, Flutter and Compose Multiplatform
(a rewrite of the interface, with calls still needing native code), and a fully native app (three codebases). The web version
stays for iPhone and computers, with calls that work while a page is open.

### 7.17 Calls: Cloudflare Realtime TURN
Chosen: Cloudflare's managed relay, with 3-hour logins issued when a call really starts and revoked when it ends. Why
(`voice-calls.md`, item 21): a relay must take traffic from the internet; a managed one means no extra server to run, open or
patch, and Gom only makes outgoing HTTPS calls to it. Fallback if Cloudflare is ever unwanted: a small rented server with
coturn. Without it a call gets a direct connection only, which fails between some networks.

### 7.18 Calls: REST steps, no trickle ICE, set-up data in memory
Chosen: call steps as REST requests with socket frames, one offer or answer carrying all its addresses, and that data kept in
memory only. Why: REST keeps the rule from 7.2 (`voice-calls.md`, item 14); no trickle ICE makes one message per side, about a
second slower to start (settled with H, 2026-11-26). The memory: it is short-lived, it holds the phones' network addresses, and
the `calls` row keeps what matters (H, 2026-12-01). Costs: a server restart fails a call that is still ringing.

### 7.19 The app is shrunk with R8
Chosen (H, 2026-12-10), replacing "not shrunk" of 2026-11-27. Why: from 15 February 2027 Google Play asks apps with more than
10 MB of code for at least 25 % optimisation, shrinking and obfuscation, and may limit an app that falls short. WebRTC's native
code looks Java classes up by name and ships no keep rules, so `android/app/proguard-rules.pro` keeps them; a shrunk build without
those crashed as a call was answered. CI builds a release so that R8 runs on every change to the app. Costs: CI cannot make a call,
so a change to the rules, to WebRTC or to the build tools needs a call tried on a shrunk build.

### 7.20 Updates reach open pages by themselves, only when nothing is lost
Chosen: files are fingerprinted, the socket's `ready` frame names the page version, and a page reloads by itself only when that
loses nothing; `Pages.PageVersion` is raised by hand for a change old pages cannot work with, and they are then refused with
`update_required` and reload (`docs/operations.md`). Why (decisions of 2026-11-25 and 2026-11-26): a reload loses what is being
typed, so a page moves to a new version only when nothing would be lost (typed words are also kept), and is forced only for a
change that old pages cannot work with.

### 7.21 One image, with a separate migration bundle
Chosen: the `Dockerfile` makes the site and an `efbundle`, run before each start. Why: the final image holds no SDK, no Node and
no source (a `Dockerfile` comment). Why the app does not migrate itself at start: **not recorded**; the README and operations
notes say only that it does not.

A rollback starts the previous image on the newer database: migrations are not undone. So a change the previous version cannot
live with is split, adding first and removing a release later (OPS-10; `docs/decisions.md`, 2026-12-23).

Anything a release stores, the release before it must read. A new stored name takes two releases: the first reads it, the
second allows it in the column's `CHECK` list and writes it. CI compares those lists with production's
(`.github/stored-names-test.sh`) and stops at the second; accept it there after checking that production is the first.

In 3.0.0 the migrations up to then became one, `Initial` (the 61 earlier ones squashed, with the `gom_unaccent` function and the search index
written by hand at its end), so a new database started from one step and a reader did not wade through 61; each change since has added its own migration. Why now: before the
major release, with the schema checked identical to the old chain's (`docs/decisions.md`, 2026-12-10). A database already at the last
old migration keeps its tables and has its history replaced by one row, by a script run once by hand (`docs/releases.md`, 3.0.0).

### 7.22 The database holds the rules it can; a daily check holds the rest
Chosen: a rule goes into the database when a constraint can say it (a length, a blank name, one time not before another, a pin or an
upload pointing only at a message of its own conversation through a composite key, a unique place in a pack), and a limit that counts
rows (100 stickers a pack, 10 packs a person) is counted under a lock on the row it protects, like the pin and upload limits. What a
constraint cannot say (a counter not behind what was numbered, a direct chat's two people, an open group's one leader) is counted every
day by `Consistency` and logged, never mended. Why (H, 2026-12-10, after two audits): code that keeps a rule alone is one bug from
breaking it, and a race on a count is invisible in tests that send one request at a time. Costs: the composite key adds one index on
`messages` (about 10 % of its size and 3 % of an insert's time, measured on 2 million rows); the daily check reads through the indexes
(its time was not measured **[inferred]**). A speed found by measuring, not by reading: the conversation list once read every chat of the
server for each person (`docs/decisions.md`, 2026-12-10).

### 7.23 The "no connection" page is baked into each client, with no Cloudflare Worker
Chosen (H, 2026-12-16): the page lives in each client (the service worker's `offline.html`, the Linux app's own page, the Android app's native
screen), written once for the web and drawn again for the two apps, with the same two cases (no network on the device, or Gom not answering)
and the same tries. Why: a Worker or a custom error page at Cloudflare would cover a first visit too, but a custom error page needs a paid plan
and a Worker is one more outside part to keep and pay for in a project that avoids them. What it does not give: a first visit during an
outage, with nothing of Gom's loaded yet, still shows Cloudflare's own page (section 6).

### 7.24 The Linux app is Electron, got from the release or built
Chosen (H, 2026-12-15): Electron, not Tauri (WebKitGTK has no `RTCPeerConnection`, so no calls), as a deb and an rpm attached to each GitHub
release, an Arch package built from the deb, and a build from source for anything else. Why: the complaint was a browser's memory on weak
computers, and the app is the same pages in one window. An `apt` and `dnf` repository on GitHub Pages, signed with a key kept as a secret of an Actions environment that asks the owner (H, 2026-12-17), brings updates through the system's own
update (`docs/desktop.md`); Arch is served by a pacman repository of Gom's own, and Gom is not on the AUR (H, 2026-12-30). Costs: about 97 MB a
package and 288 MB installed (`docs/desktop.md`).

The app carries the pages (H, 2026-12-23, built 2026-12-26) and answers the server origin's requests for them through the DevTools
protocol's `Fetch` domain, with a second check on every response: a server taken over cannot change the code, which a page from the
server could not promise. `protocol.handle('https')` was tried first and drops `Origin`, cookies and upload progress. Costs: the pages
change only with an app update, so the server must keep answering older releases or raise the Linux minimum; a gate in front of the
server is not supported.

### 7.25 A sealed file is bytes to the server
Chosen (H, 2026-12-25): in an encrypted chat the sender's device prepares, strips and encrypts each file and its small version, and the
server streams the bytes to disk. It is told the kind (picture, video or file), which limits, the storage page and trims go by, and it
keeps no name, type, shape or length (`ContentType` is `application/octet-stream`, the name empty). The size bound is the kind's limit
plus 16 bytes for each 64 KiB begun (`SealedUploads.Most`), one rule for every kind. The small version is kept unread, once, and its
bytes are added to the upload's size, so a flood of them still meets the day's limit. An encrypted message takes only sealed uploads and
any other message none; a sealed one is not copied, since its key is inside its own message. The media list answers with the encrypted
messages its sealed files belong to, each once (`messages`), rather than repeating one on every file. The content policy lets a page show
and play what it opened itself (`blob:`). The page does this for pictures so far (`Scripts/e2e/pictures.ts` prepares, `files.ts` opens and holds what
it opened in memory only, letting go with the message). Costs: the server cannot check what a file is, that it was stripped, or its pixels; a sealed
moving picture's own lower limit is the sender's to keep.

## 8. What this design does not give

- **High availability.** One process, one database, one uploads folder. A restart closes the sockets (they reconnect at once) and fails a
  ringing call. There is no failover.
- **Delivery guarantees for notifications.** They are best effort and are never retried (7.15). Messages themselves are
  guaranteed by the database and the cursor.
- **Big calls, or iPhone calls with the app closed.** A call is one-to-one, voice or video with screen sharing; a group talks in
  audio rooms of at most six, peer to peer, with one shared screen (`threads-and-rooms.md`). A browser takes calls only while a
  page is open.
- **Notifications on a phone without Google Play services** (7.14).
- **Secrets at rest beyond the basics.** The two-step key is sealed (AES-256-GCM, `TwoStepKeys.cs`); of the backup code only a
  SHA-256 is kept (`BackupCode.cs`). The keys and how to replace each are in `configuration.md`.
- **A virus scan of uploads.** A file is stored as sent and only ever served as a download, with a warning on app files; who
  can send one is a person the owner let in.
- **A first visit during an outage.** The proxy's own page shows, since nothing of Gom's has loaded to show anything better (7.23).
- **Updates of the Linux app for someone who installed a downloaded file.** They add the repository once; until then it is downloaded again by hand, and Settings says when a newer one is out (7.24).
- **Backups.** They are run outside this repository; what Gom asks of them is in `docs/operations.md`.
- **A load test with uploads.** One with 10 million messages of text was run (`docs/next-session.md`); a test with several people
  uploading pictures and videos is still to do.
