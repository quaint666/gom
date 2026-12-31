# Backend reference

One ASP.NET Core 10 process (`src/Gom.Web`): Kestrel, the API, one WebSocket endpoint, the pages and the background jobs,
with PostgreSQL and a folder of uploaded files behind it. `docs/architecture.md` says why it is shaped so; this file says
where things are and what holds them together.

## Layout

| Folder | Holds |
|---|---|
| root | `Program.cs` (wiring), page serving (`Pages.cs`, `Assets.cs`), version rules (`AppReleases.cs`), errors. |
| `Auth/` | Sessions, sign-in and its limits, two-step, invites and resets, sign-up, account deletion, security headers. |
| `Social/` | Friends, blocks, conversations, groups, threads, rooms, reports. |
| `Chat/` | Messages, reactions, pins, receipts, stickers, disappearing messages, calls. |
| `Chat/Live/` | The socket, the connection registry, frames, live delivery. |
| `Uploads/` | Attachments, pictures, video cleaning, the blob store, trimming. |
| `Push/` | Web Push and Firebase. |
| `Keys/` | The server's part of end-to-end encryption. |
| `Data/` | `GomDbContext`, entities, locks, consistency checks. |

There is no controller, repository or service layer. Endpoints are static methods mapped by one `Map…` extension per file,
they use `GomDbContext` directly, and a rule shared by two of them is a static helper beside them.

## Start-up

`Program.cs`, in order: handle `--vapid-keys` and exit; bind configuration and limits; register services (the service
provider validates on build, so a wiring mistake stops the start); run the one-off commands (`--two-step-off`,
`--owner-reset-link`, `--sign-in-reopen`) and exit; build the pipeline; map endpoints (the key endpoints only where
`Encryption:Enabled`); render each page once; run.

Settings that would make the server misbehave are refused at start: a missing connection string, uploads folder or two-step
key, a half-set TURN key, bad App Links, and encryption switched off once an encrypted message is stored.

## Pages and what clients are told

Every page is the same HTML shell with `data-page` (which script runs) and `data-limits` (every limit the server holds, as
JSON), rendered once at start (`Pages.cs`). The script and style names are swapped for fingerprinted copies only when the
copy's content matches its name (`Assets.cs`), so a stale list falls back to the plain names. A client with no page from the
server gets the same facts from `GET /api/client` and the public pages' words from `GET /api/pages/{language}`, both built
at start from the files the web build wrote.

## The request pipeline

```mermaid
flowchart LR
    R([request]) --> T[telemetry port] --> F[forwarded headers] --> S[security headers] --> E[failures to 500]
    E --> X[static files] --> W[WebSockets] --> O[origin check] --> U[unknown page to /]
    U --> V[too-old app or page: 409] --> A[authentication and policy] --> H([endpoint])
```

In order:

1. telemetry port, when set (nothing else answers on it);
2. forwarded headers, only when `ForwardedHeaders:Hops` is above 0;
3. `SecurityHeaders`: a strict content security policy (no inline script or style), `no-store` for pages and API;
4. `ServerFailures`: any unhandled exception becomes `500` with a request id, logged with the route pattern, never the URL;
5. static files (fingerprinted names are immutable);
6. WebSockets; `OriginCheck`;
7. unknown browser addresses redirect to `/`;
8. refusal of too-old apps, then of too-old pages;
9. authentication and authorization, then the endpoint.

## Authentication and authorization

`SessionAuthenticationHandler` hashes the cookie token, loads the live session with its unlocked user, and builds the
claims; at most once an hour it slides the expiry and re-sets the cookie. Three policies: the default (approved members),
`SignedIn` (also waiting requests) and `Owner` (owner with two-step).

Passwords are hashed with ASP.NET's PBKDF2 hasher after Unicode NFC normalisation. Hashing runs through `HashLimiter`, so a
flood of sign-ins cannot take every core. An unknown Gom ID costs the same time as a wrong password. Two-step keys are
stored sealed with a key from configuration.

**Slowing guesses** happens twice (`Auth/SignInAttempts.cs`). In memory, per address (an IPv6 /64) and per Gom ID, a wait starts
after the third wrong try, one second and doubling up to 60, and is forgotten after 15 quiet minutes. In the database, per Gom ID and
device, the 10th and 20th wrong tries in a row hold every try for an hour and the 30th closes it. A browser that has signed
the person in is counted apart from strangers (`Auth/DeviceCookie.cs`), so someone guessing does not lock the owner of the
account out. The count is taken before the password is checked, so tries sent together cannot all get in.

```mermaid
flowchart TB
    r([POST /api/session]) --> d[is this browser known to the person?] --> g{allowed to try now?}
    g -->|no| held([429 or 403])
    g -->|yes, counted| v[check the password<br/>a bounded number of slots]
    v -->|wrong, locked or no such ID| no([401 invalid_credentials])
    v -->|right| t{two-step on?}
    t -->|no code sent| ask([401 code_required, try not counted])
    t -->|wrong code| bad([401 invalid_code])
    t -->|off, or code taken| s[hold the person's row:<br/>password and two-step unchanged?<br/>add the session]
    s --> after[end the session this browser held,<br/>tell older sessions, remember the browser, set the cookie]
```

**Passwords** need 15 characters, or 10 with two-step, at most 128, not in the embedded list of common ones and not made of
the Gom ID. The rules apply when a password is set, never at sign-in. **Codes** are TOTP (30-second steps, one step of
drift, never taken twice) or a single 23-character backup code that is replaced when used.

A session lasts 30 days after its last use by default, with no maximum unless one is set. **Deleting an account**
(`Auth/AccountDeletion.cs`) keeps the row, emptied and disabled, leaves every group (leadership passes to a deputy, else the
longest-standing member), and removes friendships, sessions, keys and unsent uploads in one transaction. Public keys that
others need to check old signatures are kept, retired.

Membership is checked on every read, send and delivery, from the database (`Chat/MemberAccess.cs`), not from a cached list.

## Writing safely

The pattern for anything that changes a conversation:

```
begin transaction
  lock the conversation (or take the counter with UPDATE … RETURNING, which locks it)
  re-check what may have changed while waiting (membership, closed thread, key number)
  write rows and the stream event
commit
then: publish to sockets, answer, enqueue notifications
```

Who takes which lock:

```mermaid
flowchart TB
    send["send, edit, react, take back, pin"] --> conv[("conversation row")]
    group["join, leave, remove, rename, settings, threads, rooms, call end"] --> conv
    steps["MLS key steps and handovers"] --> conv
    signin["sessions, password, two-step, keys, devices, pins of chats"] --> person[("person row")]
    limits["daily upload bytes, pinned chats, packs"] --> person
    lists["waiting requests, contact messages"] --> named[("named advisory lock")]
```

Queries are LINQ. Raw SQL appears only for atomic steps, always parameterised through interpolated `SqlQuery` /
`ExecuteSql`.

## Live delivery

`ConnectionRegistry` maps a person to their open sockets (bounded per person; the oldest makes room). Each `Connection` has
a **bounded queue and one writer loop**: producers only enqueue and never wait, so one slow phone cannot stall a sender. A
full queue closes that socket; it reconnects and syncs from its cursor. Frames are serialised once and shared.

A socket re-checks its session periodically, and ending a session closes its sockets at once. On shutdown every socket is
told (1012), so clients reconnect immediately.

## Notifications

After commit a job goes on a bounded in-memory queue (`PushQueue`; when full the notification is dropped and counted, never
the send). `PushSender` sends off the request path: devices side by side, one device in order (`DeviceLanes`). Web Push
encryption and VAPID signing are implemented in `Push/WebPushCrypto.cs`, checked against the RFC 8291 example. Only known
push hosts are accepted as endpoints, so a registration cannot aim the server at its own network. FCM messages carry ids
only; the app asks for the words with its session. Calls ring on their own queue (`CallPusher`). Nothing is retried, except
one ring that FCM asks to be retried.

## Uploads

```mermaid
flowchart TB
    u([upload]) --> may{member, may write,<br/>within the pace and the day?}
    may -->|no| refuse([refused before the body is read])
    may -->|yes| enc{encrypted chat?}
    enc -->|yes| sealed[kept unread, written to disk as it arrives]
    enc -->|no| mp4{starts as an MP4?}
    mp4 -->|yes| video[written to disk, location blanked in place]
    mp4 -->|no| kind{what do the bytes say?}
    kind -->|moving picture| moving[every frame checked,<br/>metadata blocks cut]
    kind -->|still picture| still[re-encoded as WebP, with a small one]
    kind -->|other video| stays([422 location_stays])
    kind -->|anything else| file[kept as sent, served as a download<br/>sound may play]
```

A picture is decoded, turned upright, scaled and **re-encoded as WebP**, so no original metadata survives. Moving pictures
keep their bytes with the metadata blocks cut out; MP4 location and time boxes are blanked in place; a file whose location
cannot be removed is refused. Decode memory is budgeted (`MemoryGate`, `ImageLimiter`) so large uploads cannot exhaust the
container. Video is streamed to disk. Files live behind `IBlobStore` (`DiskBlobStore`: write beside, then rename), named by
server-made ids. A per-person 24-hour byte limit is checked under the person's lock.

One picture is decoded at a time by default (`Uploads:ImageSlots`); a caller that waits too long gets `503 busy`. A moving
picture is checked frame by frame before it is kept, with limits on size, frames and total pixels, judged from the header
first.

Rows are deleted before files, and a daily sweep removes files older than a day that no row names (it deletes nothing when
those are more than 20 and more than half of all files, since that points to a wrong database).

## The owner's tools

- **Storage** shows sizes by group and by person, and one-to-one chats only together. A trim of files marks the rows removed
  and deletes the bytes; a trim of messages deletes messages and all that hangs off them, 5,000 per transaction so sends are
  not held up. The page shows a preview first; the server takes a trim only with the word `Delete`, and leaves a notice naming
  nobody.
- **Reports** hold a copy of the reported message and the five before it as the reporter saw them. The reported person is
  told nothing.
- **The announcement channel** is one conversation, made at start, that every member is in and only the owner (with
  two-step) writes in.
- **Contact messages** from the privacy page are capped per day for everyone and deleted after 180 days by default.

## Encryption, the server's part

Protocol in `docs/encryption.md`: MLS per chat for key agreement, a content key per key number, a message key per message,
Ed25519 signatures by device keys, keys linked between a person's devices by QR code, and a backup sealed under a recovery
key the server never sees. The server stores opaque bytes, checks their sizes and owners, puts MLS steps in one order, and
refuses readable content in an encrypted chat. It verifies no signature: a server trusted to verify would need no checking.
The one exception to "opaque" is a report, whose reporter sends the single message key that opens the reported message
(`Keys/ReportedMessage.cs`).

## Background jobs

All are `BackgroundService`s; each survives a failed run and tries again.

| Job | When | Does |
|---|---|---|
| `DisappearingJanitor` | every 30 s | deletes messages past their deadline |
| `CallJanitor` | every 5 s | ends calls that rang out, went silent or may not go on; tidies rooms |
| `GroupPurger` | when woken, and every 5 min | removes disbanded groups in small batches |
| `AttachmentJanitor` | every 10 min | deletes uploads never sent |
| `EndedJanitor`, `ContactJanitor`, `ReportJanitor`, `WelcomeJanitor` | hourly | ended sessions, links and sign-in counts, old contact messages, reports, MLS welcomes |
| `OrphanJanitor`, `ConsistencyJanitor` | at start and daily | orphan files; data invariants |
| `PushSender`, `CallPusher`, `TurnRevoker` | on their queues | notifications; taking back relay logins |

## What is only in memory

Open sockets, rate-limit buckets, the short sign-in throttle, call set-up data, linking requests, the notification queues
and which phones have a notification to close. A restart loses them by design: clients reconnect and sync, a ringing call
fails, a linking code is shown again, a queued notification is lost. **This is why Gom runs as one instance**; a second
node would need shared delivery and state.

## Failure behaviour

The database away: requests answer `500` with a code, sockets stay and ask again, `/healthz` answers 503. A push service
or TURN away: the message is unaffected; a call tries a direct connection. A deploy: sockets close with 1012 and open pages
move to the new version when nothing would be lost.

## Observability

Structured logs; the image build records the commit. Metrics for Prometheus on `Metrics:Port` when set: ASP.NET, Kestrel,
runtime, Npgsql, and Gom's own (`gom.sockets.open`, `gom.sockets.closed`, `gom.push.dropped`, `gom.push.failed`,
`gom.password_checks.refused`, `gom.pictures.waiting`, `gom.pictures.refused`). No message content or request URL is logged.

## Tests

`tests/Gom.Tests` starts the whole application in memory against a real PostgreSQL. A test names the requirement it checks
(`docs/requirements.md`, `docs/testing.md`), and `tools/check-requirements.mjs` enforces it in CI.
