# Next session: where things stand and what comes next

Last checked 2026-12-26 (the release being built; older parts of this file 2026-12-24). `VERSION` says 3.7.0, the newest published on GitHub.
A large release is being built, not yet published (section 0). Designed and not built: threads and audio rooms (`docs/threads-and-rooms.md`).
What each release brought is in `docs/releases.md`, and the reasons are in `docs/decisions.md`. This file is only the present: where things stand, what is next, what is limited and what nobody
has seen yet. Claims are marked **[verified]** (seen in the code or real output), **[stated]** (someone said so; who is given), or **[inferred]** (reasoned, not tried).

## 0. The release being built

One release holds three things (H, 2026-12-26): encrypted files and groups, a native Android app, and a Linux app that carries its own
pages. Encryption stays off in production until then; the order of the release is in `docs/operations.md`.

**On `main`** **[verified: the pull requests are merged; CI ran on each]**:

- Server: sealed uploads, edits and reactions, group keys, handover, restart.
- Web: sealed files, pictures, video and voice; edits, reactions and forwarding; AVIF, HEIC and TIFF redrawn and other videos copied
  into a clean MP4; group keys, "Cho vào", the weekly key refresh, a group's safety numbers, earlier keys handed on in a group, former members' messages and
  group mentions; joining again and starting stuck keys again.
- Android, the native app (`android/native/`, under its own id, never published): sign-in and the screens before it, the phone's store,
  the chat list with live delivery, reading, sending, replying and reacting in unencrypted chats, Settings and account; the Kotlin file
  formats and the MLS library's group rules. The released web-view app is still the one people have.
- Linux: the app carries its own pages, with encryption always on.
- CI: the web in real Safari on macOS and an iPhone simulator; an upgrade and a rollback with encryption on.

**Night of 2026-12-27, on the `native-look` branch, not merged** **[verified on the build VM's emulator, not on a phone]**:

- Settings, Profile, conversation info and the friend's page drawn as the web draws them; a video call button in a chat's header.
- The public pages drawn by the app. They need the server's `GET /api/pages/{language}` (pull request #788); until that is on a
  server the app shows the web pages there, so the native ones **have not been seen on a phone or against a real server**.
- "Files on this phone"; the opening screen in the chosen colour; one request for each thing on opening.
- Screens compared side by side with the live web pages and matched; the media page opens encrypted pictures and files.
  **Not compared:** sign-in screens, the conversation row menu, the Groups tab, friend requests, calls, the public pages.

**2026-12-28, on the `share-sealed` branch** **[verified on the build VM's emulator, not on a phone]**: sharing from another app
into encrypted chats, and all of the owner's parts as screens of the app. The owner's screens have been run against a fake server
only; what they delete on staging is really deleted.

**Left to build:**

- Android: in groups the app makes the first keys, starts stuck ones again, shows the lines of the keys and members' safety numbers
  and seals mentions **[inferred: written, not compiled or run]**. It does not seal a group's files, voice, edits or reactions,
  and a reply from a group's notification is not sealed; its notification of a sealed message does not say you were mentioned.
- Native app: encrypted chats, contacts, groups, media, stickers, QR and recovery-key screens, notifications with Reply, calls, sharing
  into the app, the owner's two screens, the upgrade from the web-view app. The requirement lines for these are approved (H, 2026-12-26)
  and join `docs/requirements.md` as each screen is built.
- Then: the privacy text checked again, an upgrade test with sealed files, a benchmark of the old app against the native one, one
  consistency check, and a security check that attacks the server from outside and with an account (tell H first: H clears the messages
  and leaves some as targets).

**Seen on test machines, 2026-12-26** **[verified: virtual machines]**: the Linux app upgraded from 3.7.0 keeps its sign-in, and encrypted
messages, pictures, a video, notifications, a voice call and screen share worked; the native app's sign-in and chat list worked, and it
came back from the background with no blank frame. **Not seen:** anything on a real phone or iPhone, Android notification Reply and
incoming calls (they need Firebase), the Linux app's crash report when it is stopped by the system (open), a group with keys used by
several real devices.

**Watch:** the Safari job has failed from a slow or missing macOS runner, not from the code, and passed on a rerun.

## 1. Where things stand

- **Account extras** (2026-12-24, ACC-30 to ACC-33, FRD-14 to FRD-16): sign out all other devices, `--owner-reset-link`,
  `Clear-Site-Data` on sign-out, and blocking a group member who is not a friend. The command and the sign-out header were run
  against a local server, Chromium dropping its cache without holding up sign-out (about 0.3 s, a small cache) **[verified]**.
  **Not seen:** the new screens in a real browser or on a phone, and a large browser cache.
- **Accounts were hardened** (2026-12-24, #628, #629 and the two pull requests after them): sessions replaced on a change, a
  backup code, two-step required of the owner, new-sign-in and account notices, a sign-in log, a previous two-step key, and link
  secrets after `#`. Why is in `docs/decisions.md`. **Not seen:** the new screens in a real browser or on a phone, the Android
  app's wording of the account notifications on a device (it needs a new release), and a key change on a real server.
- **CI guards a rollback and the image** (2026-12-23, #621, #622; `docs/architecture.md`, 6): the version production runs is
  tested on each build's database, the image is scanned, and `test` is required on `main`. The upgrade check was seen to fail on
  a real fault and pass with the fix, and its re-run by tag passed once **[verified]**. Builds and tests run in CI, not on the
  development machine (H, 2026-12-23).
  Added the same day: `main`'s image is scanned every week (#624; run once by hand, passed), and the images CI only runs are
  pinned where Dependabot reads them (#625; its first run read them) **[verified]**. Production was released at `2ae20d914632`
  the same day, with `PROD_TAG` and `PROD_APP_DIGEST` set to it **[stated: the deploy side; the variables verified]**.
- **The pages are all Preact** (2026-12-17). H had it on staging and then production, and tried on real devices the typing,
  reading, touch, media, call and group checks of the move; all held **[stated: H, 2026-12-17]**.
- **`docs/requirements.md`** says what Gom must and must not do; a test that checks a line carries its ID. A few built lines have no test yet
  (`node tools/check-requirements.mjs` lists them). ACC-15 and CON-3 are marked `[assumed]` and wait for H.
- **The 61 migrations are one, `Initial`** (#419). A database from before 3.0.0 needs the one-time baseline in `docs/releases.md` (3.0.0) first.
- **Speed and the database** were measured on a synthetic server of 200 people, 10,000 chats and 2 million messages (2026-12-10):
  the conversation list read the whole server for each person (142 ms, now 17 ms), a send takes about 8 ms in the middle, 98 % of the
  updates of read positions are in place, and the search index is about three quarters of an insert's cost and 218 MB at that size
  **[verified; synthetic, not production]**. `pg_stat_statements` is on in staging and production **[stated: H's output]**: read it
  after some days of real use (the query is in my notes; section 2).
- **Google Play:** H's account is verified and the app exists (`io.github.quaint666.gom`, free). **Internal testing** is where the family
  and friends install from; Gom stays there, not public, for now (`docs/decisions.md`). The listing, Data safety, app access (a reviewer
  account without two-step sign-in), content rating, and the foreground-service and full-screen-intent declarations were filled in
  **[stated: H]**. The build machine uploads a tag itself and promotes it to the closed track (`docs/android.md`); its service account may
  release to testing tracks of this app only **[verified: screenshots, 2026-12-02]**. A phone takes an update from Play by itself
  **[stated: H, 2026-12-02]**; a phone with an APK from before uninstalls it once, then installs from Play.
- **Size and speed with text only** were measured with 10 million messages and 21 people sending 30 a second (2026-11-28, #208 to
  #211): sends 17 to 50 ms in the middle; a far search 7 to 25 ms; a trim of a million messages and a disband of 800,000 with no failed
  send. Still slow and left so: the owner's storage page (2.9 s) and trim previews (1 to 1.5 s). The database memory and the migration
  timeout that test found are in `docs/operations.md`.
- **Vulnerability reporting** on GitHub is on, so `SECURITY.md`'s link works **[verified: `gh api`, 2026-12-01]**.
- **Tests:** CI's `tests` and `android` checks are the count; no number is kept here, since it is wrong the day after.
- **The Linux desktop app** (`desktop/`, `docs/desktop.md`; H, 2026-12-15: deb and rpm from the GitHub release, an AUR `-bin` package written,
  Windows dropped) is built and on `main` (#473 to #499): the window, tray, notifications and server screen, screen sharing with sound from
  one app, the packages and their install checks in clean Debian, Ubuntu, Fedora and Arch containers, start at sign-in, the log and "Report a
  problem", recovery and the "cannot connect" page, the call alert with Mute and Hang up (`gom-desktop --toggle-mute` too), a pasted invite
  that lands on the join page, and an update row in Settings. Electron 45.7.0 (Chromium 156, Node 24) **[verified]**; Tauri was set aside because
  WebKitGTK 2.54 has no WebRTC, and its return is planned for 2.56, about March 2027 **[stated: Igalia's plan]**. Seen on Ubuntu 24.04 GNOME
  Wayland in a VM: the sandbox with the deb, native Wayland, portal screen share and the sound picker, the tray, notifications, the call alert **[verified]**.
  Not tried: Plasma, Ubuntu 26.04's desktop, typing Vietnamese, the keyring. Measured on one machine (2026-12-15): an Electron window idles near
  310 MB against 450 MB for a Chrome tab; 2,000 loaded messages cost 150 to 350 MB in the page until trimmed **[verified; synthetic]**.
- **Offline, on all three clients** (2026-12-16): one bar across the web window; a "no connection" page with two cases and its own retries on the
  web, in the Linux app and in the Android app; the server closes its sockets with 1012 on a stop. The one thing left as it was: a first visit
  with nothing cached during an outage shows the proxy's page (`docs/architecture.md` 7.23). An unsent message waits in the browser's storage
  and is sent once, also after the tab is closed **[verified: real Chrome, 2026-12-17]**; a typed draft survives a reload and not a closed tab, on purpose.
- **Invite links in the Android app** (#496): the server vouches for the app at `/.well-known/assetlinks.json` from settings (`docs/configuration.md`);
  it works only once the production server has `AppLinks__AndroidPackage` and its fingerprint set and the app is installed from Play **[not yet
  seen: the real check needs a live deploy]**.

## 2. Work queue (agreed order)

Each is discussed first (design, decisions, what cannot be verified), then built.

**Stopped here to release 3.6.0** (H, 2026-12-18). **The next big round, together:** encryption, threads, audio rooms and the other large changes
(`docs/encryption.md`, `docs/threads-and-rooms.md`). Encryption comes first (H, 2026-12-23; `docs/encryption.md` §9).

**Done, in 3.1.0: 1:1 video calls** (2026-12-12), deployed to production and tried once there, the production app against H's phone, both
ways, voice then video **[stated: H]**. What is left, with what was found and never tried, is in `docs/voice-calls.md` section 2d.
**Done, in 3.2.0: screen sharing in 1:1 calls** (2026-12-13), on staging and production **[stated: H]**. Left to try on real devices:
the phone answering a call and then watching, and whether a friend hears themselves when tab or computer sound is shared. The rest
never tried is in the 3.2.0 entry of `docs/releases.md`. Agreed for later, not designed (H, 2026-12-13): audio rooms (any number in a
group, at most 6 people in each, one of them sharing a screen), and polls.
**Done, in 3.3.0 and 3.3.1: the rest of screen sharing** (H, 2026-12-14; `docs/voice-calls.md` 2f). With 3.3.0 on Play, turning
sideways in a phone's browser and the phone's sound, muted or not, were tried on a call **[stated: H, 2026-12-14]**. Not seen: on a
phone, 3.3.1's "Stop sharing" notification; whether muting silences a real microphone while the phone's sound goes; a first press of
"Dừng" after coming back by the notification was ignored 2 times in 14 on the emulator **[verified]**, cause unknown.
**3.3.2: what is left.** H and a friend try it on production (`docs/testing.md`); bugs go into 3.3.3. Open: a shared Meet tab's sound
stopped after about 30 minutes while the Meet still played for the sharer (seen once on 3.3.1 **[stated: H]**). The old code captured
it with echo cancelling, noise suppression and automatic volume on **[verified]**, which 3.3.2 turns off; the silence itself was not
reproduced.
**Agreed, not started: chat bubbles for messages** (H, 2026-12-12: yes for messages, no floating bubble for voice calls). Discuss first: a
shortcut per chat, `BubbleMetadata` on the message notification (`Notices.kt` already uses MessagingStyle), and a resizable activity that shows the chat.

0. **Play listing images**, if not made yet (nothing here says they were): phone, tablet and Chromebook, English on some and Vietnamese on others, from
   a seeded Vietnamese demo with no real people (the seed script and the plan are in my notes, not in the repository).
1. **Read `pg_stat_statements`** on staging after a few days of real use, then on production (H asked to be reminded): the calls and
   mean time of the busiest statements. It decides whether anything else needs a look; the list query was the one found so far.
2. **Left from message delivery:** a browser that is closed keeps its notification after you read elsewhere until Gom is opened there (a browser's push must show
   something); which phones were told of a chat is kept in memory, so after a restart they clear when Gom is opened; not tried on a device: a mention added by an
   edit, the app's recovery after FCM drops messages, the 5-second wait; not seen: the window-focus rule in Firefox and Safari, and the closed-at-once notification
   in Safari on an iPhone. Contacts and Settings are still built when the page is idle and fetch then (about 20 requests on opening); H has not said to change it.
3. **Encryption, the native app and the Linux app's own pages:** being built, section 0. Calls tied to chat keys are not in this release
   (H, 2026-12-26). Unmeasured: a real phone's camera, the app's web view, Firefox 125 and Safari 17.5.
4. **Going public on Play** is on hold (H, 2026-12-01). If it resumes: 12 testers for 14 days on the closed track (`docs/testers.md`),
   then the production application.
5. **The Linux desktop app**, in this order (H, 2026-12-15), each part discussed first and shown as a diff. (a) Done: the page's side, the rules, the
   window. (b) **Screen share.** Done for video: the app's own picker on X11 and the system's dialog on Wayland (`desktop/src/screen.ts`;
   the Wayland path is written from Electron's docs and not yet seen). Sound is built, from one chosen app: `audio: 'loopback'` gives a silent track on
   Linux, and Chromium lists no "monitor" input **[verified]**, so the app makes a virtual speaker and microphone with `pactl`, links the
   app's output to it with `pw-link`, and the page opens that microphone (`docs/desktop.md`). A real tone came out of the microphone on
   PipeWire 1.6 **[verified, laptop]**; Ubuntu 24.04 has 1.0.5 **[stated: Ubuntu's package page]**, and Wayland and the real Electron
   window are not yet tried. (c) **Packaging and CI:** done (`desktop/electron-builder.yml`, `desktop/package.mjs`,
   `.github/workflows/desktop.yml`): a deb and an rpm for x64 with the version from `VERSION`, installed and checked in clean Debian,
   Ubuntu and Fedora containers, and attached to a release with `SHA256SUMS` when the owner publishes it. Not built: AppImage, arm64. (d) **The AUR package** `gom-desktop-bin`: done in `desktop/aur/` (built from the release's deb, checked in a clean Arch in CI); its
   `pkgver` is set by `aur/update.sh` after the first desktop release (3.4.0), and publishing it to the AUR is H's. (e) **Updates through `apt` and `dnf`:** **built and switched on** (H, 2026-12-17; the first real run is after 3.4.0 is published): `desktop/repo/` and `.github/workflows/repo.yml` make a signed repository from the newest three releases and deploy it to GitHub Pages; it is tried in CI on every change (install, upgrade, refuse a bad copy, in five distributions). Done by the owner: Pages with "GitHub Actions" as its source, the `repo-publish` environment (owner as reviewer, `main` only) with the key as `GOM_REPO_SIGNING_KEY`. Left: the first real run (approve it in Actions after the release's packages are attached), and whether Pages takes the 89 MB deb. The R2 bucket from the earlier design exists and is unused. The AUR upload waits for registration to reopen. (f) **Real-desktop checks:** Wayland screen share
   through the portal, the tray on GNOME (AppIndicator), Vietnamese typing (ibus, fcitx), Ubuntu's limit on user namespaces for
   Chromium's sandbox (the package needs the setuid `chrome-sandbox`), the keyring, and a click on a real notification.

   (g) **Extras** (H, 2026-12-15 to 2026-12-17): **done.** A: start at sign-in, the log and "Report a problem", the page's wake lock (#488). B: the
   incoming-call alert and the tray's Mute and Hang up (#492); reconnect after resume needed nothing new, and "away" was dropped (Gom has no
   presence). C: a pasted invite keeps the invite (#493; new links are `/join/#<token>`), `gom-desktop --toggle-mute` (#497), the update row in Settings (#498), and https App Links
   in the Android app (#496). Not built, on purpose: a global shortcut (Wayland has no portable way to grab one), `gom://` on the desktop, and
   the crash report Ubuntu shows when a session ends (documented, `docs/desktop.md`). **What is left:** the 3.4.0 release (H's word), then
   the checks on Plasma and Ubuntu 26.04's desktop, and a Safari and Firefox sweep of the pages. The test machines are virtual machines
   (Ubuntu 24.04 and 26.04 on GNOME, and 26.04 on Plasma 6.6).

Dropped for now (H, 2026-12-02): a webhook that posts into a group, link cards, and any Peekbox or Bloomy integration (Gom stays its own
project; they keep calling `navigator.share`). Their designs are in the git history of this file.

Not being built [H, 2026-11-25]: a cache for reads or message search. Measured instead (2026-11-28 and 2026-12-10): reads were fast;
what was slow got its own fix (#208, #210, #211, #417).

Later: a load test of the app at its 512 MB limit with several people uploading pictures and videos (the 2026-11-28 test sent text only;
the app peaked at about 220 MB); the next whole-repository review (`docs/repo-review.md`) at the end of the queue.

## 3. Known limits

These are accepted for now. H chose on 2026-12-02 to leave as they are: the storage page's speed, a short search, the jump limits,
voice as WAV, the video size cap, the wait behind a block, pins and reactions after "delete for me", an invite shown once, the
small harmless limits, and the trim notice's reload.

- "Typing…" is only a hint: a page that is behind misses it, it needs both people to share their reading (the
  read-receipts switch), and a typing frame over the server's pace is dropped quietly.
- A mention is "@" and the member's name as written when it was sent: a member who changed their name since, or left,
  shows as plain words (the chat still lists it as a mention for the person it named). Two members with the same name are
  told apart by the id the sender chose, not by the words.
- `@all` rings no one through a mute; only a named member does (not if they blocked the writer). Adding `@all` in an
  edit tells no one.
- The mention arrow sits at the top corner of the thread, not the bottom as the mockup had it.
- The announcement channel is made at start (once there is an owner) and joined as each person becomes a member; if the
  database is not migrated yet the start only logs it and the next start makes it, so apply the migrations before the
  first start. Only the owner writes there (`owner_only`), a person waiting for approval or a deleted account is not in
  it, a member cannot leave or hide it, and it is not a group (no members list, no group page). Its title is the
  reader's language ("Thông báo" / "Announcements"), given by the page and by the notification text, not stored.
- "Có gì mới" lists releases written by hand in the strings: a release that forgets its entry shows an older "latest" in
  Settings. The release pull request carries it (`docs/releases.md`).
- An invite link is shown once; lost, it is revoked and made again.
- The trim notice says "Ảnh và tệp gửi trước …" whatever the filters were; each trimmed file shows its own placeholder.
- A page that receives a trim notice reloads that conversation from its newest page, so someone scrolled far up lands at
  the bottom.
- Notifications on Android pop up only after the site's notification category is set to show pop-ups; browsers create
  it at the default level **[stated: Chromium's behaviour, as researched on 2026-11-25]**.
- Notifications cannot work in a browser without a push service of its own: Helium and ungoogled-chromium removed
  Google's and have none (imputnet/helium#927 asks for Mozilla's). Gom says so after 20 seconds **[stated: Helium's issue
  tracker]**.
- After "delete for me" on a conversation, pins and reactions of the old messages stay for everyone else; they are only
  hidden for that person, as everything before the clear is.
- A request to someone who blocked you waits for good unless they unblock; then it shows to them like any other. They get no notice
  or push of it, and the asker is not told why.
- A new friend shows in both lists as an empty one-to-one chat ("Chưa có tin nhắn"), with no unread count: notices never count as unread.
- "How they found you" on a friend request's card is worked out (a group in common, else their Gom ID or your link); nothing
  records it.
- Gboard's GIF button does not insert into Gom in Chrome, Brave or Firefox for Android [stated: H tried all three]. Chrome
  has an "IME media insertion" flag for it, but Brave does not offer it; in the apps people use it works, so it is left
  **[stated: H, 2026-12-02]**.
- An open chat page learns of a deploy when its socket reconnects: about 30 s in a local test, since the reconnect waits
  grow while the server is down [verified]; other pages within ten minutes or when shown again. Pages loaded before #133
  send no page version, so `Pages.PageVersion` cannot force them; they still move over through #132.
- Files picked and not sent, and a change to a sent message, hold the reload by itself (the bar stays); typed words are
  kept only in the tab that typed them (`sessionStorage`).
- A video goes within 45 MB: the page lowers its bitrate, then drops to 480p, so about 8½ minutes with sound fit; a longer
  one, or one the device cannot convert that is over 45 MB, fails in the tray and has to be cut first.

- A voice message is a WAV file, about ten times the size the browser's own recorder makes (1.9 MB a minute): the
  recorder's WebM or fragmented MP4 has no length a browser shows and cannot be sought in.
- Sound sent before 1.2.0 stays a download: its type was stored as "file" when it came.
- Disappearing messages cannot reach notifications already shown on a phone, screenshots or forwarded copies (the panel
  says so). A message is deleted by the server within 30 s of its time; open pages take it away at its time themselves.
- A search for a word of one or two letters still reads the whole conversation: the index works on three letters at a
  time. A jump back reaches at most 2,000 messages, the picture viewer 1,000 messages with pictures; past that the
  message is not shown.
- The card of who reacted hides if a mouse leaves its reaction sideways before reaching the card; moved straight onto it,
  the card stays. A phone's card closes on a press anywhere else, and that press still does what it presses.
- The 1,834 stickers make the stickers folder about 22 MB of the image (was 6.3 MB); a phone loads only the ones it shows.
- Disbanding a group ends the request when the group is closed; its messages and files are deleted in the background, 5,000 messages
  at a time, and a restart carries on where it stopped (`docs/decisions.md`). The group is gone for everyone at once; its
  storage is freed over the next minutes **[inferred]**.

- A moving profile or group picture is kept as sent: at most 5 MB, not cut; what a camera or an editor put beside its frames
  (where, when, with what) is taken out. A cover cannot move. A picture set on 1.8.1 or earlier has only the 256 px square until set again.
- A moving profile or group picture moves in every circle it is shown in, with no pause button: up to 5 MB to fetch each,
  and more work for a phone when a list shows several (not measured). Where less motion is asked for, its first frame
  stands in its place, which for some GIFs is nearly blank **[stated: H's own GIF]**.
- "Giới thiệu" is 200 characters in 5 lines. The pages' fields count a joined emoji as several characters, so fewer of
  those fit than the number says; a name is likewise at most 60 as the database counts.
- Zoom goes to four times what is on the screen, so a small picture gets soft; there is no double tap, and the browser's
  own page zoom no longer applies over the chat's picture viewer.
- On a server rolled back to 1.8.1, the large profile pictures and covers stay on disk untouched (1.8.1's cleanup does not
  know their names) **[verified: the name pattern at `v1.8.1`]**.
- A pin is at most four, in an order the person sets; a person who had five has the oldest unpinned. Everyone's colour was set back to
  Ngọc when the five pairs replaced the 24 colours and 18 gradients (2026-12-09).
- The sticker limits (100 a pack, 10 packs a person) count packs and stickers that are not deleted; a deleted sticker keeps its place
  number, so a pack's numbers can pass 100.
- An avatar's initials come from a name's first and last words, so "Nguyễn … (bạn cấp ba 12A1)" shows "N1".

## 4. Not verified yet

Whether a Dependabot or a fork's pull request can read `PROD_TAG` and `PROD_APP_DIGEST`: if not, its `images` run fails at the
upgrade check. Look at the next Dependabot pull request.

From 2026-12-23, seen only when it happens: the weekly scan starting by itself and GitHub's mail when it fails, and the monthly
`common-passwords` run, which now reads Node's version through `.github/pin.sh`.

From 3.0.0 (2026-12-10). Seen on an emulator only (Android 16, WebView 158), not on a phone: the notification with Reply and Mark as read,
the offline screen, Back. Not seen anywhere: a real phone's text size (the sweep scaled each element's own size, which is like Android's
text zoom but is not it), the held-menu highlight on a phone, the delivered tick from a push alone, the chat on screen staying quiet in the
app, the cookie renewal from the app's requests, a screen reader, and Safari (macOS or iOS: only Playwright's WebKit was run). At 150 %
text on a 320 px screen the tab labels wrap to two lines and a chat's name is cut to "Nguy…" next to the call and info buttons: both
degrade gracefully and were left. The new database rules were run against a scratch database with deliberately dirty rows and the suite,
and the baseline was run on a copy and on staging; production's own run is the first thing to confirm (section 1).

From the work in 2.0.0: a real phone's push for a friend request or its acceptance, in a browser and in the app
(the app's part is tested only as parsing); the friend-request card in Firefox, Safari and the app's web view. H tested the share fix
and calls (both ways, a Wi-Fi to mobile switch) on a phone against staging on 2026-12-06 and they worked **[stated: H]**.

From 1.9.0. H saw on 2026-12-04, with `main` deployed: a photo over 1 MB accepted behind the real proxy, old pictures still
showing after the migration, pinch and drag on a phone, saving a picture from the zoom viewer (it is named `large.webp`),
the installed web app's top edge without the jagged line, a moving profile picture still under reduced motion, and then
moving in the chat list, the header and Settings **[stated: H]**. Not confirmed:

- Saving a profile picture or cover in a real Firefox (H reported saving as working without naming the browser; the
  automated Firefox reports no download, as it does for the chat viewer's older save button).
- Several moving pictures in a long list on a phone: how smooth it stays and what it costs the battery.

Older:

Seen working on H's Android phone and in the app on 2026-12-01 **[stated: H]**, so no longer listed: the group panel, the list
sheets and a friend's long press; reaction badges and the call screen without its label; the announcement channel, "Có gì
mới" and an announcement's notification; swipe to reply, double tap, the "@" list and a mention's notification; a held finger
in the app's WebView; the caller's picture on the ringing screen; voice messages in the app; two-step sign-in with a real
authenticator app; the launcher and status-bar icons; a page reloading by itself after the phone slept; the owner's sticker
packs; the background names; videos from another phone.

- 1.8.1: the sweep of leftover files has never deleted a real one in production (tests only); a restore under its rule was not
  tried; the number set in `Site__BackupKeepDays` was worked out from the declared backup retention, not read from the running
  jobs; the Vietnamese privacy sentences were not reported seen in a browser.
- The group panel between 900 and 1199 px (the info page now shows there); the handle on a sheet is drawn, not draggable; a
  request waiting in "Quản lý nhóm" and a ban were covered by tests, not seen in a browser.
- **A call that failed once.** One call in about 50 between two apps failed after #171; it is reported as a one-time anomaly
  **[stated: H, 2026-12-01]**. If it comes back, the failing phone's `adb logcat -d -s GomCall` tells why (a phone may have
  run out of its three tries for addresses, or no route between the phones worked). The retry was seen only on the answering
  side, on an emulator (it fixed every empty first answer).
- A Chrome error after sign-in: Playwright's Chrome 158 reports an uncaught "Transition was aborted because of invalid state.
  ViewTransition opt-in disabled" on the page change that follows sign-in (the page works; Firefox and WebKit report nothing). The
  only view-transition code was the `@view-transition { navigation: auto; }` rule in `50-motion.css` (since 2026-12-06 `slideThread` in `motion.ts`
  also starts same-document ones, only for a phone's conversation opening and closing); the cause was not found and
  nothing was changed. With an installed Chrome on 2026-12-05, a sweep saw no page error, but a later check driven by Playwright saw this one again after sign-in. Look at it again if it shows in a real Chrome's console or in the app's WebView **[not verified in either]**.
- Helium itself: the fix follows its issue tracker and fakes in tests; neither Helium nor Brave is installed here.
- The stickers in Safari or any WebKit, and the stickers and the card of who reacted in the Android app's WebView. The card was
  checked in Playwright's WebKit (mouse and touch) on 2026-12-02 **[verified]**.
- Disbanding a group of hundreds of thousands of messages after the change to the background: the 800,000-message timing was
  measured before it, and a real server restart in the middle of a purge was not tried. H cannot make a group that large, so it is accepted untested (covered by tests and batches).
- Before 1.8.0, on staging, H checked on a phone: Share into Gom with the real page, a share made while signed out, a shared video, and
  taking a reaction back; and the first start sealing the two-step keys **[stated: H, 2026-12-02]**. Production's first start of 1.8 was fine **[stated: H, 2026-12-02]**.
- The storage page, the trim placeholders, the owner's parts, the welcome page, group pictures and the sticker choices in
  Firefox and Safari (Chrome only).
- That a picture still in a browser's one-day cache after a trim does not reappear.
- Videos on an iPhone's Safari, HEVC from an iPhone, and how long a long video takes to convert on a slower phone (on this
  Linux PC's Chrome a 4-minute 1080p clip took 35 s, a 6⅔-minute one 57 s **[verified]**).
- The minimum page version was checked in Chrome and Firefox only.
- Voice messages on Safari (Mac or iPhone): recorded only in Chrome and Firefox with fake microphones. Playwright's Linux
  WebKit has no `MediaRecorder`, so Gom rightly shows no microphone there.
- `autocomplete="one-time-code"` offering the two-step code from a notification.

- **Dependabot's security alerts for npm in `desktop/`** (21 on 2026-12-17: `tar` 18, `minimatch` 2, `glob` 1; all development-only, nested in
  `electron-builder` 26, which runs when the packages are built and is not in the app). `tar` is forced to 8.1.9 by an `overrides` entry in
  `desktop/package.json` (H, 2026-12-17): electron-builder uses it only to unpack tool archives of targets Gom does not build, and the deb
  built and every test passed with it. The other three stay: `minimatch` 10 and `glob` 7 cannot be forced, as `@electron/asar` calls their old
  interfaces and breaks packaging (tried). Wait for electron-builder 27 (alpha now), then drop the override, bump it and run the container
  checks again. `@types/node` was bumped to 26 by Dependabot although the decision (2026-12-15) is types matching Electron's Node (24).
- **The Linux desktop app:** Wayland (the window, the portal's screen share), the tray on GNOME, a click on a real notification, typing
  Vietnamese, the keyring, the Wayland screen share and sound in it, and a package installed on a real Debian, Ubuntu, Fedora or Arch desktop (CI installs each in a clean container).
  Seen: the window on X11 under a virtual display, the real shell against a stand-in server (`desktop/tests/launch.test.ts`), and a
  notification reaching a stand-in notification service with its body escaped **[verified]**. A local `dotnet test` of
  `ContactTests.Messages_past_their_time_are_deleted_and_never_listed` failed alone and on a clean `main` on one machine and passed in a
  full run; CI is green **[verified]**; the cause is not known.
