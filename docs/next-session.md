# Next session: where things stand and what comes next

Last checked 2026-12-04: 1.8.1 is the last release; `main` is ahead of it and not released. What each release brought is in `docs/releases.md`, and the reasons are in
`docs/decisions.md`. This file is only the present: where things stand, what is next, what is limited and what nobody has
seen yet. Claims are marked **[verified]** (seen in the code or real output), **[stated]** (someone said so; who is given),
or **[inferred]** (reasoned, not tried).

## 1. Where things stand

- **On `main`, not released** (since 1.8.1; #301 to #310, where #307 reached `main` through #308): on a computer your own
  message's menu opens leftwards and one bar runs along the top; a trim takes what was sent up to and including the chosen day;
  profile and group pictures are cropped by the person, keep a large copy and may move; a cover picture and "Giới thiệu" on a
  profile, laid out as one on the card and in Hồ sơ; joined emoji in names; profile pictures and covers open large, with one
  zoom there and on chat pictures; `/ws` takes HTTP/2's CONNECT; a refusal in Settings shows on a phone. One migration,
  `ProfileCoverAbout` (two nullable columns on `users` and an index); no new required setting; `Pages.PageVersion` is
  unchanged. The Android app's code is unchanged since `v1.8.1` **[verified: `git diff v1.8.1 -- android`]**, so the app gets
  all of it through the pages.
- **Next:** H deploys `main`, tries what section 4 lists, and then the release pull request is made (`docs/releases.md`); it
  would be 1.9.0, since there is something new for the people using Gom **[inferred from `docs/releases.md`]**.
- **The last release** is 1.8.1, tagged `v1.8.1` on `edbd1f4`, published on GitHub 2026-12-03 **[verified: `gh release view
  v1.8.1`]**, in production and on Play's internal testing (version code 10801) **[stated: the 1.8.1 session, 2026-12-04]**.
  It brought the privacy policy's two server settings and the cleanup of leftover files. What is on `main` since was swept on a local
  copy in Chrome, Firefox and WebKit on 2026-12-04, branch by branch; the sweep found the hidden refusal, fixed in #309
  **[verified]**.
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

0. The release after H's checks (section 1). Nothing else is queued; the next piece of work is H's to choose.
1. **Going public on Play** is on hold (H, 2026-12-01). If it resumes: 12 testers for 14 days on the closed track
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
- A request to someone who blocked you waits for good unless they unblock; then it shows to them like any other.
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
- "Giới thiệu" is 200 characters in 5 lines. The pages' fields count a joined emoji as several characters, so fewer of
  those fit than the number says; a name is likewise at most 60 as the database counts.
- Zoom goes to four times what is on the screen, so a small picture gets soft; there is no double tap, and the browser's
  own page zoom no longer applies over the chat's picture viewer.
- On a server rolled back to 1.8.1, the large profile pictures and covers stay on disk untouched (1.8.1's cleanup does not
  know their names) **[verified: the name pattern at `v1.8.1`]**.

## 4. Not verified yet

For H's check of `main` before the release (nobody has seen these):

- **Behind the real proxy:** setting a profile picture, a group picture and a cover with a photo over 1 MB (a proxy limit
  raised only for attachments would answer 413 on these other addresses, `docs/operations.md`); the migration on the real
  database; the page afterwards with old pictures still showing.
- **On a real phone** (browser and app): pinch and drag in the zoom, in a chat picture and a profile picture; the crop
  dialog's pinch; saving a picture from the zoom viewer in the app (it will probably get a name such as `large.webp`
  **[inferred from the app's download code]**).
- **Saving a profile picture or cover in a real Firefox:** the automated one reports no download, as it does for the chat
  viewer's older save button.
- An installed web app's top edge (the bar fix was checked on a bare page, not an installed app).
- A moving profile picture with reduced motion switched on in the system's own settings.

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
  only view-transition code is the `@view-transition { navigation: auto; }` rule in `50-motion.css`; the cause was not found and
  nothing was changed. Look at it again if it shows in a real Chrome's console or in the app's WebView **[not verified in either]**.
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
