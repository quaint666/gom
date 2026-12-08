# Next session: where things stand and what comes next

Last checked 2026-12-06: 2.1.0 is the newest release in `VERSION`; 2.0.0 is the newest published on GitHub **[verified: `gh release list`]**. What each release brought is in `docs/releases.md`, and the reasons are in
`docs/decisions.md`. This file is only the present: where things stand, what is next, what is limited and what nobody has
seen yet. Claims are marked **[verified]** (seen in the code or real output), **[stated]** (someone said so; who is given),
or **[inferred]** (reasoned, not tried).

## 1. Where things stand

- **3.0.0 is planned, not built** **[stated: H, 2026-12-07]**: the Material 3 redesign with Gom's flavour, the app notification work and the server notice fields,
  as 14 stacked PRs merged together. Everything decided is in `docs/redesign.md`.
- **The look is being redone** **[stated: H, 2026-12-07]**: `docs/redesign.md`'s visual choices are reopened; its server and Android parts stand.
  The new look is still in planning and not yet written up.
- **2.1.0** (#335 to #339) is made by the release pull request that wrote this: the slide, the colour and background sheet, 24 colours, 18 gradients, 34 backgrounds. H deployed `main` and looked at the colours and backgrounds on a phone: they look right **[stated: H, 2026-12-06]**. The tag, the production pin and the Play step wait for H's "go"; the Android app's code is unchanged since 2.0.0, so Play needs no new build **[verified: `git diff v2.0.0 -- android`]**. Not seen: Safari, Firefox and the app's web view for the slide.
- **2.0.0** (#314 to #334) is tagged `v2.0.0`; its release says the web is live and the Android app is on Play's internal testing **[verified: `gh release view v2.0.0`]**. It holds: the
  fourth whole-repository review's 17 findings fixed in ten batches (uploads required and one picture decoded at a time, roles
  checked under the lock, counted limits, announcement privacy, sealed two-step keys only, logs and errors, code moves, the
  start line, optional metrics); five fixes from a look through five years of exploits (Android share accepts only `content://`
  addresses from other apps, a call's description must be one sound stream, pictures judged by their first bytes before
  decoding, SkiaSharp 4.158.1, `npm ci --ignore-scripts`); and friend requests that are told and answered (#330 server and
  pages, #331 the Android app): a number on the contacts icon, a notice, a push, and Gom's own person card with Chấp nhận, Từ
  chối and Chặn. Also the encryption design (`docs/encryption.md`, section 10 the library). **[verified: `git log v1.9.0..main`]**
- **Friend requests were checked** on a local copy in Chrome at phone size (badge, notice, card, accept, the new chat in both
  lists), with 1,409 server and 1,264 page tests green **[verified: 2026-12-06]**. Not seen: a real push on a phone (needs the app
  and FCM), the Android notice, and Firefox, WebKit and the app's web view.
- **Why 2.0.0:** by `docs/releases.md`'s own rule this is a major release: the server now refuses to start without `Uploads__Path`,
  `Calls__Enabled` and `Calls__AppsTakeCalls` no longer exist, a stored two-step key that does not open stops the app, and
  `Metrics__Port` is new. H chose 2.0.0 over 1.10.0 **[stated: H, 2026-12-06]**; the release notes must say what an operator has to
  set, and the homelab (online) must be told which build, and that staging deploys `main` by itself.
- **1.9.0** (#301 to #312): H deployed `main` before it, tried the new parts behind the real proxy and on a phone, and
  reported that they work, #311's moving small pictures after a second deploy **[stated: H, 2026-12-04]**. Released as `v1.9.0`.
- **Before it** was 1.8.1, tagged `v1.8.1` on `edbd1f4`, published on GitHub 2026-12-03 **[verified: `gh release view
  v1.8.1`]**, in production and on Play's internal testing (version code 10801) **[stated: the 1.8.1 session, 2026-12-04]**.
  What 1.9.0 adds was swept on a local copy in Chrome, Firefox and WebKit on 2026-12-04, branch by branch; the sweep found
  the hidden refusal, fixed in #309. #311 was checked the same day in the three, at desktop size: a test GIF moved in the
  chat list, the header, beside a group message and in Settings, and stood still under reduced motion **[verified]**. The
  Android app's code is unchanged since `v1.8.1`
  **[verified: `git diff v1.8.1 -- android`]**, so the app gets all of it through the pages.
- **Google Play:** H's account is verified and the app exists (`io.github.quaint666.gom`, free). **Internal testing** is where
  the family and friends install from, and H and a friend on the tester list can open the app **[stated: H, 2026-12-02]**;
  1.7.2's bundle sits unused on the closed track **[stated: H, 2026-12-01]**. Gom stays on internal testing, not public, for
  now (`docs/decisions.md`). The listing, Data safety, app access (a reviewer account without two-step sign-in), content
  rating, the foreground-service and full-screen-intent declarations were filled in **[stated: H]**.
- **The Android app's updates** come from Play. The build machine uploads a tag itself (`docs/android.md`); its service
  account may release to testing tracks of this app only. Its Gom permissions, seen in two screenshots of Play Console
  (2026-12-02): Admin off; View app information and View app quality information on; Release to production off; Release apps
  to testing tracks on; Manage testing tracks and tester lists off; Manage orders and Manage store presence off
  **[verified: screenshots]**. Not seen: the rest of that page and the account-level permissions **[H says confirmed]**. The first upload, of 1.7.3, worked (1.8.0 went the same way):
  built from the tag, signed by the upload key, release 10703 committed to the `internal` track **[verified: `gom-build`
  output, 2026-12-02]**. A phone takes an update from Play by itself **[stated: H, 2026-12-02]**. A phone with an APK from before uninstalls it once, then installs from Play.
- **Seen by a person on a phone:** a held finger in the app's WebView, focus returning in dialogs, and the rest of what was
  waiting for a phone work **[stated: H, 2026-12-01]**. What nobody has seen is section 4.
- **Size and speed** were measured on a local copy with 10 million messages, 21 people sending 30 a second with their
  sockets open (2026-11-28, #208 to #211): sends 17 to 50 ms in the middle; a far search 7 to 25 ms (was 6.6 s); a trim of a
  million messages and a disband of 800,000 with no failed send and at most 21 connections. Still slow and left so: the
  owner's storage page (2.9 s) and trim previews (1 to 1.5 s), which count every message **[verified]**. The database memory
  and the migration timeout that test found are in `docs/operations.md`.
- **Vulnerability reporting** on GitHub is on, so `SECURITY.md`'s link works **[verified: `gh api`, 2026-12-01]**.
- **Tests:** CI's `tests` and `android` checks are the count; no number is kept here, since it is wrong the day after.

## 2. Work queue (agreed order)

Each is discussed first (design, decisions, what cannot be verified), then built.

**Message delivery, to be fixed in the building session** (H, 2026-12-08; found by reading the send, live, catch-up, receipt and push
code; editing, recall, reactions, uploads and calls were not read). Its place against the items below is not decided.
- A chat loaded earlier is not caught up after a reconnect: reopening it misses messages and "seen", until something new arrives or the page
  reloads **[verified: a temporary script test]**. `Scripts/pages/chat.ts`: `show` loads only an unloaded thread, and `state` syncs only the open one.
- In `show`, `else markRead(id)` now belongs to the person-card `if`, so reopening a one-to-one chat can skip marking it **[verified: code]**.
- A push is sent and shown for the chat being looked at, and is not cleared when the message arrives there **[verified: `PushSender`,
  `sw.js`, `PushService.kt`]**; H sees it **[stated]**.
- A message is marked read while the thread is scrolled up or the window is behind another **[verified: `markRead`]**.
- A message that failed to send is not kept in the outbox, so a reload loses it **[verified: `persist`]**.
- Reading on one device clears no notification on the others **[verified: code]**.
- A `slow_down` retry asks from a cursor already past a gap, so the gap may stay **[inferred]**.
- Wanted [H]: one tick sent, two ticks delivered (new), the reader's small picture for seen; no notification for the open chat. Proposed,
  not agreed: read means the chat is open, the window in front and the message on screen.

1. **The encryption session** (H, 2026-12-06): `docs/encryption.md` phases 3 to 8 at once, one release after 2.0.0 (its number chosen then). Nothing is built. Phase 3 holds
   the QR scan (or its typed-code alternative), the new-sign-in notice, QR codes for friend and invite links, and the device keys,
   backup and recovery key. Library: ts-mls 2.0.0 pinned (section 10). Unmeasured: a real phone's camera, the app's web view, Firefox
   125 and Safari 17.5.
2. **Going public on Play** is on hold (H, 2026-12-01). If it resumes: 12 testers for 14 days on the closed track
   (`docs/testers.md`), then the production application.

Dropped for now (H, 2026-12-02): a webhook that posts into a group, link cards, and any Peekbox or Bloomy integration (Gom stays
its own project; they keep calling `navigator.share`). Their designs are in the git history of this file.

Not being built [H, 2026-11-25]: a cache for reads or message search. Measured instead (2026-11-28): reads were fast; what
was slow got its own fix (#208, #210, #211).

Later: a load test of the app at its 512 MB limit with several people uploading pictures and videos (the 2026-11-28 test
sent text only; the app peaked at about 220 MB); the next whole-repository review (`docs/repo-review.md`) at the end of
the queue.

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
- The `TrimMessages` migration's `Down` cannot restore the reply key once a trim has left an answer to a removed message.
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
- Two-step sign-in has no backup codes (H): a lost phone needs the owner's reset link, or the server command for the
  owner. The key is stored sealed under `TwoStep__EncryptionKey` (1.8).
- A search for a word of one or two letters still reads the whole conversation: the index works on three letters at a
  time. A jump back reaches at most 2,000 messages, the picture viewer 1,000 messages with pictures; past that the
  message is not shown.
- The card of who reacted hides if a mouse leaves its reaction sideways before reaching the card; moved straight onto it,
  the card stays. A phone's card closes on a press anywhere else, and that press still does what it presses.
- The 1,834 stickers make the stickers folder about 22 MB of the image (was 6.3 MB); a phone loads only the ones it shows.
- Disbanding a group ends the request when the group is closed; its messages and files are deleted in the background, 5,000 messages
  at a time, and a restart carries on where it stopped (`docs/decisions.md`). The group is gone for everyone at once; its
  storage is freed over the next minutes **[inferred]**.

- A moving profile or group picture is kept as sent: at most 1 MB, not cut, and a moving WebP keeps whatever metadata it
  came with. A cover cannot move. A picture set on 1.8.1 or earlier has only the 256 px square until set again.
- A moving profile or group picture moves in every circle it is shown in, with no pause button: up to 1 MB to fetch each,
  and more work for a phone when a list shows several (not measured). Where less motion is asked for, its first frame
  stands in its place, which for some GIFs is nearly blank **[stated: H's own GIF]**.
- "Giới thiệu" is 200 characters in 5 lines. The pages' fields count a joined emoji as several characters, so fewer of
  those fit than the number says; a name is likewise at most 60 as the database counts.
- Zoom goes to four times what is on the screen, so a small picture gets soft; there is no double tap, and the browser's
  own page zoom no longer applies over the chat's picture viewer.
- On a server rolled back to 1.8.1, the large profile pictures and covers stay on disk untouched (1.8.1's cleanup does not
  know their names) **[verified: the name pattern at `v1.8.1`]**.

## 4. Not verified yet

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
- Gradients on an iPhone: Safari supports a background fixed to the screen only in part, so each message may show the
  whole gradient instead.
- `autocomplete="one-time-code"` offering the two-step code from a notification.
