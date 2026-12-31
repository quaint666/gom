# Android app reference

A native Kotlin app with Jetpack Compose (without Material), a client of the same API and socket as the pages. Building and
publishing are in `docs/android.md`; how the parts work together is in `docs/architecture.md`, section 4.

## Modules

```mermaid
flowchart TB
    app["app<br/>process, activity, push,<br/>gives core its calls, rooms, notices"]
    core["core<br/>screens, state, API calls,<br/>encryption, local copies"]
    calls["calls<br/>WebRTC, call and room services"]
    notices["notices<br/>notifications and FCM registration"]
    net["net<br/>HTTP client, cookies, sealing"]
    mls["mls<br/>OpenMLS in Rust through UniFFI"]
    shared["shared<br/>Kotlin generated from the web sources"]
    shares["shares<br/>what another app shares to Gom"]
    app --> core
    app --> calls
    app --> notices
    app --> shared
    core --> net
    core --> shares
    core --> shared
    core --> mls
    calls --> net
    calls --> notices
    calls --> shared
    notices --> net
```

`core` knows nothing of Firebase, WebRTC or Android's call system. It declares three interfaces (`PhoneNotices`, `PhoneCalls`,
`PhoneRooms`), each with a do-nothing default, and `app` supplies the real ones when it builds the one `Gom` object of the
process (`NativeApp`). `baselineprofile` ships nothing: it records and times the app's start (`docs/android.md`).

Two flavours, `prod` and `staging`, install side by side. The server's address and Firebase values are build properties and
never in the repository. Release builds are shrunk with R8.

## Entry points (`app`)

| Class | Started by | Does |
|---|---|---|
| `NativeApp` | the process | builds `Gom` lazily, sets up notification channels, starts Firebase when the build has its values |
| `MainActivity` | launcher, a link, a tapped notification, a share | hosts `GomScreens`; takes the tapped path, the link or the shared files from the intent |
| `PushService` | FCM | calls go to `CallService`; everything else to `Notices` |
| `NoticeReceiver` | a notification's Reply button | seals and sends the reply through the same outbox rules as the app |
| `UpdatedReceiver` | the app was updated | takes over the web-view app's sign-in and registers for push again |

The other components are in `calls`: `CallActivity`, `CallService`, `RoomService` and `RoomShareActivity`.

## The HTTP client (`net`)

`GomHttp` is the only way to the server. It accepts an `https` origin only, follows no redirect, and adds `Origin`,
`Gom-App-Version`, a `User-Agent` naming the app, and the two cookies (`__Host-gom`, `__Host-gom_device`). A call that gets no
answer returns status 0 and does not throw. Once the server says the release is too old, nothing is sent except
`GET /api/client` and sign-out, and no socket is opened. `CookieStore` keeps the two cookies in a file sealed with AES-GCM
under an Android Keystore key.

## Inside `core`

| Package | Holds |
|---|---|
| root | `Gom` (the wiring), account, sign-out, the other ways in, local copies, media cache, pictures, carry-over |
| `screens` | every screen, in Gom's own look; `GomScreens` is the root |
| `chats` | the list, catching up, search, what a person does to a chat, threads and rooms requests |
| `thread` | one conversation: rows, outbox, receipts, mentions, changes, forwarding, media |
| `live` | the socket while the app is in front |
| `e2e` | keys, MLS sync for chats and groups, envelopes, sealed files, trust, linking, replacement |
| `send`, `video`, `sound`, `stickers` | the upload tray and job, video conversion, voice messages and playback, stickers |
| `contacts`, `groups`, `owner`, `settings` | requests and parsing for those screens |
| `notify`, `share`, `calls` | the edges to notifications, sharing and calls |

State is held in plain classes that the screens observe; there is no dependency-injection framework. Requests block and run
off the main thread. Answers are parsed by hand with `org.json`: a field that is unknown, missing or of another type reads as
absent, and an unknown socket frame is passed over.

## Signing in and out

`Account.state()` asks `GET /api/me`. No session cookie means no request. A 401 drops the cookie; if the server says the person
ended this session from another device (`ended_by_you`), everything of theirs is wiped too. Another person signing in removes
the previous one's copies. A sign-out the server did not take changes nothing.

`carriesRecoveryKey` is checked before any form is sent: a password field holding something shaped like a recovery key is
refused on the phone.

## What stays on the phone

Everything is under the no-backup folder.

| What | Where | Sealed |
|---|---|---|
| Session and device cookies, an unsaved backup code | two files | Keystore key `gom.cookies` |
| Device keys, account key, MLS states, content keys, pins | one file per item, file name is a hash | Keystore key `gom.keys` |
| Messages, event cursors, chat list, outbox | SQLite `chats.db` | outbox and opened words only |
| Attachments, pictures, previews | `media/`, least recently used goes first | sealed files stay sealed |

`chats.db` runs without a write-ahead log and with `secure_delete` on. A message that is taken back, removed or expired is
reduced to a tombstone (no words, no files), also where another message quotes it. Each row carries the number of the event
that last wrote it, so an older event cannot bring words back. The media cache is 1 GB unless the person chooses 2, 5 or 10 GB.

## Keeping in step

```mermaid
sequenceDiagram
    participant S as Server
    participant L as Live
    participant C as ChatList
    participant U as CatchUp
    participant DB as chats.db
    L->>S: GET /ws
    S-->>L: ready
    L->>C: connected()
    C->>S: GET /api/conversations
    C->>U: newest event number of each chat
    loop one chat at a time, only chats with messages held
        U->>S: {"t":"sync","c":chat,"after":cursor}
        S-->>U: events (hasMore?)
        U->>DB: apply
    end
    S-->>L: event n
    L->>U: event n
    alt n is cursor + 1 or older
        U->>DB: apply
    else a number is missing
        U->>S: sync after cursor
    end
```

`Live` holds the socket only while the app is in front. It replaces the socket after 60 seconds of silence or a change of
network, retries after 1, 2, 4 and up to 30 seconds with part of the wait taken off at random, and stops for good on 4401
(sign-in over) and 4426 (app too old). The list is shown from the phone's copy before the server answers. Events that arrive
while the list is being fetched are laid over the answer, which may be older than they are.

## Notifications

```mermaid
sequenceDiagram
    participant F as FCM
    participant P as PushService
    participant N as Notices
    participant S as Server
    F->>P: data only: type, chat id, message id
    P->>N: show(push)
    N->>S: GET /api/push/notice?c=&m=
    S-->>N: title, body, sender, seq, expiresIn, noReply
    opt the message is encrypted and the level is "words"
        N->>S: GET /api/conversations, then the one message
        N->>N: open it with this phone's keys
    end
    N->>N: one notification per chat, up to 8 lines
    N->>S: POST /api/conversations/{id}/delivered
```

The push carries no words. When the words cannot be fetched, a plain line is shown. Reply is offered only where the words are
shown; a reply that does not go out stays in the notification with a note. A disappearing message's line is removed when its
time is up, by Android's timeout for the whole notification or an inexact alarm for one line. Account notices (a new sign-in, a
changed password) each get their own notification and are worded on the phone, except a new sign-in, which names the device.

## Calls

`CallService` is a foreground service that owns a `CallEngine` (the protocol and its states, no Android types), a `WebRtcMedia`
connection, its own `LiveSocket` and the registration with Android's Telecom. The call screen only shows the engine's state.

```mermaid
stateDiagram-v2
    [*] --> OUTGOING: start
    [*] --> INCOMING: ring push, then GET /api/calls/{id}
    OUTGOING --> CONNECTING: accepted frame
    OUTGOING --> INCOMING: both called at once, theirs wins
    INCOMING --> CONNECTING: answer
    CONNECTING --> ACTIVE: media connected
    OUTGOING --> ENDED: declined, busy, missed, refused
    INCOMING --> ENDED: caller gave up, answered elsewhere
    CONNECTING --> ENDED: not connected within 30 s
    ACTIVE --> ENDED: hang up, or down for 60 s
    ENDED --> [*]
```

- There is no trickle ICE: an offer or answer waits up to 3 seconds for addresses and is not sent without any.
- A connection that is down for 2 seconds is restarted by the caller only, again every 5 seconds, and given up after 60.
- Relay logins are renewed 10 minutes before they run out, or at half their life when that is shorter.
- The call socket is opened only during a call. When it reconnects, `resync` asks the server for what it missed.
- An offer or answer from outside is checked to be one audio and at most two video streams before WebRTC reads it.
- The timings are compared with the page's by a unit test, so both clients behave alike.

## Audio rooms

`RoomService` (a microphone foreground service) runs a `RoomEngine` with one connection to each other person. The one who joins
offers to everyone already there; a later joiner's offer is answered. A connection not up after 8 seconds is offered again. A
new certificate fingerprint in an offer means that person joined again, and the old connection is dropped. A room is not a
call: Telecom is not told and nothing rings. Screen sharing adds one video slot to each connection, and the upload rate is
divided by the number of people.

## Encryption

`E2e` is the entry point. It asks the server whether this device is still known, then hands the work to a `Session`. A removed
device wipes its keys. `ChatSync` (one-to-one) and `GroupSync` (groups) bring a chat to its newest MLS state:

```mermaid
flowchart TB
    R["read /api/keys/chats/{id}"] --> M["pin or check each account key"]
    M -->|"a verified person's key changed"| B["blocked until approved"]
    M --> A["apply the steps not seen"]
    A -->|"not in the group, or lost"| J["join: welcome, group info,<br/>or make it"]
    J --> R
    A --> D["remove devices that may not read,<br/>add devices that are away"]
    D -->|"another device's step won"| R
    D --> OK["ready: key number and content key"]
```

A step is saved only after the server has taken it. A sync gives up after 4 lost races. A server that reports no keys where the
phone has held some is refused, as is a state from before the one already held. The MLS rules themselves are in Rust
(`android/mls/`), reached through UniFFI.

- **Sealing:** a message key is derived from the chat's content key, the sender and the client id; the envelope is signed by
  the device. Files are sealed in 64 KiB chunks, each under a nonce that says its position and whether it is the last.
- **Opening:** the content key is looked for on the phone, then in the person's backup, then in what others handed over, then
  by syncing. What was not found is not asked for again until something changes.
- **Readable words:** `ReadableWords` decides, before anything leaves the phone, whether a chat may take them; if it cannot
  tell, nothing is sent.
- **Replacing keys** (`KeyReplacement`): every content key and pin is gathered, sealed under new keys and sent as one request.
  The old keys are dropped only after the server has taken it.

## Screens

`GomScreens` decides what stands on screen. Nothing about a person is drawn until the server, or the lack of a sign-in on the
phone, has answered; a member with a kept sign-in sees their chats before the server is asked.

```mermaid
flowchart TB
    start["app opened"] --> old{"release too old?"}
    old -->|yes| upd["update screen: update or sign out"]
    old -->|no| pend{"request to join,<br/>still waiting or refused?"}
    pend -->|yes| wait["waiting screen"]
    pend -->|no| link{"opened by an invite<br/>or reset link?"}
    link -->|yes| door["join or reset screen"]
    link -->|no| who{"signed in?"}
    who -->|no| sign["sign in, or ask to join"]
    who -->|"no answer, nothing kept"| reach["cannot reach Gom"]
    who -->|yes| code["backup code to save"]
    code --> terms["terms to accept"]
    terms --> welcome["welcome, once"]
    welcome --> add["a friend's add-me link"]
    add --> gate["KeyGate: recovery key,<br/>where encryption is on"]
    gate --> home["ChatsHome: Chats, Contacts, Settings,<br/>conversations over them"]
```

Each step between `signed in` and `KeyGate` is passed over when there is nothing to do there. `ChatsHome` owns the socket, the
chat list, the outbox and the open conversation for as long as the person's chats are on screen. Owner screens are shown only
to the owner, ask for two-step sign-in first, and keep nothing they read on the phone beyond counts. Screens that show a
recovery key are excluded from screenshots, and fields of an encrypted chat ask the keyboard not to learn.

## Sending a message

`Outbox` sends one message at a time per chat, in the order written, and keeps each on the phone until the server answers.

```mermaid
flowchart TB
    w["written: kept in chats.db<br/>with a client id"] --> j{"may readable words go<br/>to this chat?"}
    j -->|yes| p["POST the words"]
    j -->|no| s["seal, then POST"]
    j -->|"cannot tell"| q["waits"]
    p --> r{"answer"}
    s --> r
    r -->|ok| done["taken out; the message is shown"]
    r -->|"no connection, 5xx,<br/>rate limit, keys_stale"| q
    r -->|"sign-in over,<br/>app too old"| q
    r -->|"any other refusal"| f["failed: send again or delete"]
    q -->|"back in front, or after a growing wait"| j
```

A missing connection is waited out without limit; a server that keeps refusing is tried 5 times. A retry uses the same client
id, so a message cannot be stored twice. A reply typed in a notification goes through the same class; one that cannot be
sealed is not sent, and its words wait in the chat's message field.

## Uploads and media

`Tray` holds what was picked for the next message: each item is copied into a private folder first, so a restart loses
nothing. `UploadJob`, an Android `JobScheduler` job, sends two at a time and goes on after the app is left.

- A video is re-encoded to at most 720p, or 480p when it would not fit, with Android's own codecs. Whatever is sent has its
  location and recording times removed; when that cannot be done it is not sent.
- For an encrypted chat the phone does what the server does for a readable one: a still picture is drawn again as WebP, a
  moving one keeps its frames and loses its metadata, an MP4 is cleaned, and formats it cannot clean (HEIC, TIFF, raw, WebM,
  AVI) are refused.
- Plain videos play as they arrive, in 512 KiB ranges. A sealed one is fetched and checked whole, in memory.
- Voice messages are recorded to a WAV file in a private folder, sent through the tray, and sent by themselves once up.
- Gom's own stickers ship in the app; other people's are fetched once and kept.

## Sharing into Gom

`Shares` copies each shared file into the app's own storage at once, because the permission to read it is temporary. Only
`content:` addresses of other apps are read. A share waits at most 15 minutes for a chat to be chosen, takes at most 50 files,
and belongs to the sign-in it arrived in.

## The MLS library (`android/mls/`)

A Rust crate on OpenMLS, with the Kotlin side generated by UniFFI, built for `arm64-v8a`, `armeabi-v7a` and `x86_64`. Every
version is pinned exactly and `Cargo.lock` is committed. It has no state of its own: each call takes the saved group as bytes
and returns new bytes, so a refused step leaves nothing behind. The suite is
`MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519` (draft, post-quantum hybrid).

| File | Holds |
|---|---|
| `lib.rs` | create, join, welcomed, apply, step, the content key |
| `trust.rs` | whose a device is: certificates under the person's account key |
| `rules.rs` | what a commit may change; OpenMLS checks signatures, not who may do what |
| `list.rs` | the group's member list, a strict binary extension shared with the web |
| `state.rs` | the saved form of a group, with a layout byte |
| `handover.rs`, `link.rs` | HPKE for passing earlier keys and for linking a device (Android has X25519 only from API 33) |

The same rules exist in TypeScript (`src/Gom.Web/Scripts/e2e/`); shared vectors in `tests/vectors/` hold the two together.

## Permissions and links

The app asks for notifications, the microphone and the camera when each is first used. It takes `https` links of its server
under `/join/`, `/reset/` and `/add/`, and shares from any app. Backup is off and the data extraction rules exclude
everything. Minimum Android is 12 (API 31).

## Sharing code with the web

Colours, backgrounds, emoji, stickers and every word are generated from the pages' sources at build time
(`src/Gom.Web/kotlin/`), so the two cannot drift. The encryption formats are written twice, once in TypeScript and once in
Kotlin, and held together by shared test vectors in `tests/vectors/`.

## Versions

The app sends its release with every request. A server whose minimum is above it answers `app_update_required` and the app
shows only the update screen. `tests/contract/` records the answers of released versions so that the server keeps serving them.

## Tests

Unit tests for the logic (`testDebugUnitTest`), instrumented tests for screens and Keystore on an emulator, Rust tests for
the MLS rules, and lint. CI cannot make a real call: a change to R8 rules or WebRTC needs a call tried on a shrunk build.
