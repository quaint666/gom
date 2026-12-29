# Full repository review (prompt)

A prompt for a whole-repository review, so each run checks the same things the same way. Run it at the end of a
milestone and before the first deployment. Paste everything below the line to the assistant in a session started in
this repository. When a feature is built that this prompt does not cover, add its area before the review that includes it.

**Not covered (not done):** a load test with uploads (the end goal is 1,000 to 5,000 connections, although real traffic
will be far lower). The webhook that posts into a group and link cards were dropped.
Backups are run outside this repository; only what Gom asks of them is in scope
(`docs/operations.md`).

---

Review the whole Gom repository: server, browser scripts, tests, docs and mockups. Report first and change nothing until
the owner approves. Then fix in small batches, one branch and pull request each, each shown as a diff first.

## What to look for

**The owner's list**
- Dead things: unused files, CSS classes, exports, packages, tests for code that is gone, local leftovers.
- Readability and maintainability: files that do too much, misleading names, comments that no longer match the code.
- Browser compatibility: every HTML, CSS and script feature in use, checked against current data (`web-features`), not
  memory, and what happens on a browser that lacks it.
- Implicit behaviour: anything that works by default instead of by intent (a route that answers by accident, a value
  that fails to bind and becomes a default, a fetch with no timeout, a missing status check).
- Drift between code, docs and mockups: `CLAUDE.md`, `README.md`, `docs/architecture.md` (every arrow and every file it names), `docs/decisions.md`, `design/design-notes.md`.
- One source per value: an address, text, number or colour written in more than one place.

**Areas**
1. **Messages and ordering.** The per-conversation counter bumped in the same transaction as the insert; a duplicate
   send leaves no gap and no second row; fan-out only after commit; history, sync and unread agree (joined_seq,
   recalls, removals). Two sends at once, the same send twice, a recall racing a send.
2. **Sockets.** One bounded queue and one writer loop per socket; a slow client is closed (1013) and resyncs from its
   cursor; limits per user (and a "typing" frame over its pace is dropped, never an error or a close); Origin on the upgrade, whether it comes as GET (HTTP/1.1) or CONNECT (HTTP/2); membership checked on delivery, so a person removed from a group stops
   receiving at once; what a socket does when the session ends (4401) and when the database is down.
3. **Privacy.** The Gom ID appears only to self and friends; a sender is `{id, displayName}`; blocks hide; read receipts
   are one switch both ways, and "typing…" follows it; a mention names a member by the name the group already sees, never a Gom ID; the announcement channel shows nobody who else is in it (no card, picture, member list, friend request or read position through it); a friend request's notice (push, live frame, Android) is never sent to someone who blocked the asker, and a request's card opens only for the person asked, never for the asker or a stranger; the announcement channel is the same for everyone and only the owner writes in it (send, upload, copy, pin); a removed or left member sees nothing after. Search every response DTO for a field that
   leaks.
4. **Auth and sessions.** Cookie flags, Origin on every state change, no state change on GET, rate limits, what a locked
   or disabled account can still do, password and invite handling, session end on reset.
5. **Hand-made requests.** NUL in a cookie, query or body; the same request twice at once; a method the address does
   not take (405, HEAD); an id that does not parse; a body too large; a very long string. Run them as Production.
6. **Browser.** No `innerHTML` with data, the CSP, no `any`, focus after every change, keyboard use, IME composing,
   reduced motion, contrast in both themes, accessible names, outbox behaviour (ordered, retried, cleared on sign-out),
   an older answer never overwriting a newer one.
7. **Performance.** Queries per request (none inside a loop), indexes for every filter and order used, payload sizes,
   the unread and list queries on a large history.
8. **Tests.** Real PostgreSQL per class; a test for each rule above; for every fix, break the code on purpose and
   confirm a test fails; a break no test catches is a finding.
9. **Security scanning and dependencies.** Open CodeQL alerts, vulnerable NuGet or npm packages, workflow actions
   pinned by commit.
10. **Repository.** the setup in `docs/development.md` works from a clean clone; migrations apply on an empty database and on the previous
    schema; decisions in `docs/decisions.md` match what is built.
11. **Pictures and files.** A picture is decoded, made upright, scaled and re-encoded so no metadata survives; anything
    else is only ever a download with a safe type; size, pixel and per-person limits; who may fetch what (the uploader
    before it is in a message, then members who were in the conversation when it was said and did not hide it); a file's
    bytes deleted only after its row's commit; the cleanup of uploads nobody sent.
12. **Notifications.** The RFC 8291 encryption against the RFC's worked example; a notification carries no more than its
    device chose (the words, the names, or only "Tin nhắn mới"), and a message taken back replaces it;
    who is pushed (not the sender, not muted unless named in a mention and not blocking the writer, not removed, not someone who joined or cleared after it; a device with Gom open
    is pushed too, by H's choice); a 404 or 410 deletes the subscription; a slow push service never delays a send; only
    known push hosts are accepted; a browser with no push service (Helium) gets words, not a switch that never finishes.
13. **Owner tools and deletion.** Deleting your own account (what stays, what goes, the leader handing over); the storage
    view never naming who talks to whom in one-to-one chats; trims: the preview equals what is removed, "Delete" typed
    exactly, a notice in each conversation, trimmed files never fetched or forwarded again, answers to trimmed messages
    kept.
14. **The conversation menu.** Each switch is one person's own (nobody else's list changes); "delete for me" hides
    everything before it everywhere that person can reach a message (history, sync, search, pins, media, quotes,
    reactions, recall, live updates, files); a mark unread never moves the read position; pinned order; the "⋯" only on
    the open row and under a mouse; the long press (a half-second timer and the browser's own `contextmenu`, the first one wins, one menu) and the tap that may follow it; block and leave ask first, and a leader is told to hand over before leaving; a group in Contacts has its own short menu.
15. **Stickers.** The page's stickers come from the emoji list, the server takes the pictures as its list, and the two
    agree (a page test); no sticker ever offered is dropped (sent ones must still draw); each SVG is upstream's, byte for
    byte (the flags: upstream's, reduced with svgo as `docs/decisions.md` says), with no script or outside reference.
16. **Settings and looks.** Each part's address, the owner's parts refused to a member by the server as well as the page;
    every colour's text pairs at 4.5 to 1 or better in both themes; backgrounds readable under grey text; a redrawn tile
    under a new `?v=`.
17. **Versions.** The socket's "ready" names the version the pages are built from; a page reloads by itself only when
    nothing would be lost, and never in a loop; typed words kept per person in `sessionStorage` only; `Pages.PageVersion`
    raised for a change older pages cannot use, and what they send meanwhile kept in the outbox.
18. **Videos and requests to join.** A video streamed to disk within its limit, kept as sent, with the sender's still
    picture; a request to join seen only by the owner until approved, and a waiting account able to do nothing else.
19. **The group card and the dialogs.** The card shows the camera, pencil, "Thêm người" and "Quản lý nhóm" only to those who may use them, and the server refuses the rest; its member pictures open cards; every dialog comes in and goes out with the shared motion (and not at all under reduced motion), closes on the dimmed area, Escape and ✕, and puts focus back where it was; the ⓘ note is reachable by keyboard and touch; the spelling "xóa" is the only one.
20. **Open files and socket limits.** A process holds one file per open socket: the container's open-files limit must be far above the socket limits (per user, `MaxConcurrentUpgradedConnections`, `MaxConcurrentConnections`), and past a limit the app answers 503 and closes with 1013, never 500 or a crash. Run the real image at 1,024 and at 65,536.
21. **The browser floor.** The oldest supported browser is in `docs/decisions.md`; check every feature in use against it with `@mdn/browser-compat-data` and `web-features`, and say what a browser below it sees.
22. **Dialog focus.** Focus goes into a dialog when it opens and back to what opened it when it closes, by keyboard and by pointer, with Escape and with a click outside.
23. **Errors the page throws.** Open every page in Chrome, Firefox and WebKit and read the console and `pageerror` events: a script error on sign-in or on a view transition is a finding even when nothing looks wrong.
24. **Dependencies by bot.** Dependabot covers every package system in use (Actions, NuGet, npm, Docker, Gradle); its ignore rules match `docs/decisions.md`; digest pins still update.
25. **Test runner and warnings.** Tests run on the current runner without suppressed warnings; each one that passes without the code it tests is a finding.

26. **Two-step sign-in.** A code is 6 digits by RFC 6238 (HMAC-SHA1, 30-second steps), the step before and after taken, compared in
    constant time, and a step never taken twice (`two_step_last_step` is written only when later, so of 8 to 30 sign-ins with one
    code exactly one passes). The right password asks for a code and does not count as a failed try; a wrong code counts like a
    wrong password; a wrong password never reveals whether two-step is on. Turning it on or off takes the password and a code;
    the key shown is kept nowhere until its first code comes back; the owner's reset link and `--two-step-off <gomId>` turn it
    off, and nothing else does. The key is stored sealed under `TwoStep__EncryptionKey`, which the app does not start without.
    Known and chosen: no backup codes (`docs/next-session.md`, section 3).
27. **Voice calls.** Every step (start, accept, decline, hang up, relay login, sdp, alive) checks that the two are friends and
    that neither blocked the other, and a call that may no longer go on ends by itself (unfriend, block, lock, deletion, a signed-out
    device: `CallSweeper`); only a one-to-one conversation can be called; one call at a time per person (`in_call`, `call_waiting`);
    starting and asking for a relay login are rate-limited; the protocol version accepted is the current and the previous; an offer
    or answer is cleaned and bounded (`CleanSdp`) and kept in memory only, forgotten when the call ends; relay logins are issued
    only for a call that is starting or being answered, tagged with a keyed hash and never a name, and all revoked when it ends;
    a call push is data only, expires with the ring and never rings late.
28. **Disappearing messages.** The deadline is fixed when a message is sent, from the setting at that moment; only the choices
    in `Disappearing.Choices` are accepted; who may change the setting (not the announcement channel, not a group member below
    deputy, and only between friends in a one-to-one chat); the janitor (every 30 seconds) deletes due messages a conversation at
    a time, locked as a send locks it, in batches, the files' bytes after the commit, and the members' lists reload: check what a
    deleted message leaves behind (rows of reactions, pins, hides and attachments; files on disk) against
    `MessageTrim.DeleteMessages`; a message due while the server was down goes at the next sweep; open pages take it away at its
    time themselves.
29. **The Android app.** The web view loads only Gom's own https origin (and the one extra host a build names, `Origins`), and
    the bridge answers only that origin and only the top frame; the page may be given the microphone and nothing else; the data is
    not backed up (`allowBackup="false"`); only the launcher activity is exported (the call screen, the call service and the push
    service are not); the Firebase values and the signing keys never reach the repository (`google-services.json` is not
    committed); call code uses the web view's session, not a second sign-in; check what a build with no server address, or with
    no Firebase values, does; each permission in the manifest is used, and each foreground-service type is the one Android
    requires for what the service does; a share from another app is copied, never sent by itself, and deleted when unused.
30. **Profiles and looking closer.** A picture, cover and "Giới thiệu" are fetched only by those who may see who the person
    is, and go with account deletion and the leftover-file cleanup (`.l` and `.c` files too); the crop sent by the page is
    checked, and nothing of the original file's metadata survives, in a still picture or a moving one (`Uploads/MovingMetadata.cs`);
    hidden characters are refused in names, notes and "Giới thiệu" but the joiner between emoji (`PlainText.cs`); a moving
    picture asked for as one (`?moving=1`) is sent on only to those who may see it; the zoom
    (buttons, wheel, pinch, drag, keys) on real phones, and under reduced motion nothing moves that was not asked to.
31. **The Linux app and the offline screens.** The window shows only the server's own origin, with the app's own copy of the pages (only `/api` and the socket reach the server); the bridge
    answers only the server's own page and only for the messages `protocol.ts` knows, each checked again; a command-line word
    (`--toggle-mute`) counts only as the exact word; a pasted invite keeps only `/join/<43 characters>`; the log and the report never hold
    message words, names or addresses; the packages install and run in clean Debian, Ubuntu, Fedora and Arch; the release job alone may write
    to the repository and refuses a tag that is not `v` plus `VERSION`. The "no connection" pages (web, Linux, Android) treat 502, 503, 504 and
    530 as away and nothing else; `AppLinks__*` is validated at start and the file is public by design but holds no secret.

**Deployment items** (keep listing until fixed): forwarded headers (`ForwardedHeaders__Hops` matches the proxies in
front; checked live on 2026-11-25), reverse proxy WebSocket upgrade, the proxy's request body limit for files,
`AllowedHosts`, a health endpoint, log level and what the logs contain, data-protection keys, migrations before start,
the uploads backup copied as a mirror.

## How to check

- Search before claiming: every file, class, export and package against its users (`grep -rn`).
- Probe the published build (`dotnet publish -c Release`), not `dotnet run`: GET, HEAD, POST and PUT on each important
  address, once with `Accept-Encoding: gzip, br`; the WebSocket with a wrong Origin, no cookie, binary and oversized
  frames.
- Test real browsers: Chromium over CDP with a private profile; Firefox over WebDriver BiDi (`--remote-debugging-port`,
  then `ws://…/session`); WebKit through WebKitWebDriver with MiniBrowser. Say which were not run. Never `pkill`, by any
  name: `pkill -f` matched the shell running it in the second review. Stop the PIDs you started.
- WebKit keeps no `Secure` cookie over plain http, even on localhost, so the session cookie never sticks: serve the
  published build on HTTPS too (`dotnet dev-certs https -ep <scratch>/dev.pfx`, `Kestrel__Certificates__Default__Path`)
  and let the WebDriver session accept it (`acceptInsecureCerts`). MiniBrowser has no headless mode: run
  WebKitWebDriver under `xvfb-run -a` with `LIBGL_ALWAYS_SOFTWARE=1`, in its own process group.
- Playwright's own WebKit is the easier way when it runs: its build needs Ubuntu 24.04 libraries, so on another
  distribution run it in an Ubuntu 24.04 container, over HTTPS for the same cookie reason.
- Headless Firefox reports no hover device, so it takes the phone path of every `(hover: hover) and (pointer: fine)`
  rule; say so rather than reading it as a bug.
- Races need several requests at once (8 to 30), from the published build and in a test: the second review found a
  deadlock (recall against edit) and a sign-in slowdown that a burst walked past only that way.
- Support claims come from data (`npm pack web-features`), not memory.
- Recipes that found things in the third review (keep them as scripts in `tools/review/`, which Git ignores): seed two or
  three people straight into the database with a dev-only password; flood one socket past its queue and look at the close
  code; send 8 to 30 duplicate or racing requests at once with the send limiter refilled between runs (a 429 spoils a
  race); run the image with `docker run --ulimit nofile=1024` and open sockets until it fails; apply every migration to an empty
  database and to one at an older schema; make EF throw on a warning to find which query raised it; measure contrast
  from the computed colours in both themes.
- Mark every claim `[verified]` (seen in real output this session), `[inferred]` or `[stated]`. Say plainly what was not checked.

## The report

1. **Summary:** a score out of 10, the top 3 fixes, and what must happen before any deployment.
2. **Findings by area:** severity (Critical / Warning / Suggestion), file and line, the problem, the evidence, the fix.
3. **Order of work:** numbered batches, one pull request each, smallest risk first: dead code, bugs, one source per
   value, CSS, docs, deployment.
4. **Decisions for the owner:** anything that deletes content, changes an address, or changes how the project runs.
5. **Good habits** the project does not have yet.

## Found in the second review (2026-11-25): confirm they stay fixed

Run by the assistant with H on the code after #89, with Peekbox's prompt alongside. Score 7.5/10: the core rules held
(numbering under a lock, fan-out after commit, membership on delivery, re-encoded pictures); the defects were in
hand-made requests and requests at the same moment. Each fix has a test, named in brackets.

- A NUL in a search, the sign-in ID or any body naming a Gom ID reached PostgreSQL: a 500 (`HandMadeRequestTests`).
- `limit=abc` on history was a quiet 50 (`HandMadeRequestTests`; `MessageTests` had pinned the old 50).
- Recall locked the message before the conversation; with an edit at the same moment, 15 of 15 pairs deadlocked
  (`RaceTests`).
- The sign-in slowdown counted after the hash: 30 guesses at once had 18 checked (`RaceTests`, `SignInThrottleTests`).
- The upload cleaner deleted files before its rows and could delete an upload a send had just taken (`RaceTests`).
- A request to someone who blocked you said "pending" but stored nothing, so the block could be seen (`FriendTests`).
- The conversation list gave a one-to-one chat's Gom ID to ex-friends (`ConversationTests`).
- No time limit on the page's requests or uploads, and a socket outlived a session that ran out (`api.test.ts`,
  `SocketSessionTests`).
- Two server error codes had their own words but reached the page as "unknown" (`api.test.ts`).
- Asked for during the review and built: the conversation menu (#91, #92), quieter menus (#97), sticker packs (#98),
  and words for a browser with no push service (#99).
- Left, as H decided: HSTS is the proxy's (not checked here); the local .NET runtime (10.0.13) is behind the image's
  (10.0.15), a machine package for H to update.

## Found in the third review (2026-11-29): confirm they stay fixed

Run by the assistant with H after 1.7.1, with the dynamic parts of this prompt run for the first time (races, hand-made
requests on the published build, Chrome, Firefox and WebKit, `web-features` data). The core rules held: no race broke
numbering, a duplicate send left no gap, hand-made requests got clean errors, the migrations applied from empty and from
a half-way schema, and the measured contrast pairs were at least 5.75 to 1. What was found:

- A container with the usual 1,024 open-files limit crashed the app under sockets; the homelab now sets 65,536 and
  the server notes (now `docs/operations.md`) say the limit and the socket limit go together; the Kestrel limits are set in code (configuration does not
  reach the upgraded-connection limit) and an over-limit socket answers 503.
- A flood closed a socket with 1006 instead of 1013.
- Dialog focus fell to `body` on closing.
- Chrome threw a `ViewTransition` error after sign-in.
- Deleted-for-me messages, `Usable()` at its sites and the sticker files had no test.
- Smaller: two dead CSS classes, a HEAD probe with no timeout, TURN and FCM time limits written into `Program.cs`, a query
  with `Distinct().Take(100)` and no order (EF warning 10102), a stacked comment, `.tmp` files left by an interrupted
  write, and 369 xUnit1051 warnings before the move to xunit.v3.
- Left on purpose: compression is the proxy's job (nothing to do in the app), and there is no unsupported-browser notice
  (decided: documented only).
