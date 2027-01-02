# Releases

Gom is released as a whole: the server, the pages and the Android app share one number. The list of every release, with
each pull request in it, is on GitHub's Releases page; this file says how a release is made and what each one brought.

## The number

Semantic versions, `MAJOR.MINOR.PATCH`, kept in the `VERSION` file at the root of the repository. It is the only place the
number is written: the server reads it through the build and shows it in Settings ("Phiên bản v1.0.0"), and the Android
app takes it as its version name.

- **Minor** (1.1.0): anything new for the people using Gom.
- **Patch** (1.0.1): fixes only.
- **Major** (2.0.0): something people or operations must act on, such as an app and a server that can no longer work
  together, or a complete redesign of the look.
- Changes to the build, CI or docs alone do not need a release; they go out with the next one.

## Making a release

1. Each pull request carries one type label: `enhancement`, `bug`, `ci` or `documentation`. GitHub sorts a release's
   notes by it (`.github/release.yml`).
2. When what is on `main` should go to the family, a pull request named "Release 1.1.0" changes `VERSION`, adds the
   release's entry under "What's new" below, and adds the same release, first, to the app's "Có gì mới" page
   (`whatsNew` in `Scripts/strings/vi.ts` and `en.ts`, written for the people who use Gom, with no dates): Settings
   names the first entry as the latest, and the page keeps every release from 1.0.0 (a test fails when the first entry of either
   language is not the release in `VERSION`).
3. That commit is deployed to staging, checked, and promoted to production. The repository variables `PROD_TAG` and
   `PROD_APP_DIGEST` are then set to what production runs (`docs/operations.md`): CI tests each later build against them.
4. The commit production runs is tagged `v1.1.0`, and the release is published on GitHub with its generated notes. A tag
   is public and permanent, so it is made only when the owner says so. The notes start with the versions line (below).
5. Publishing the release also builds the Linux app's packages from the tag (`desktop.yml`) and attaches the deb, the rpm and
   `SHA256SUMS` to it a few minutes later; the job fails, and attaches nothing, if the tag is not `v` plus `VERSION` or a package does
   not install in a clean Debian, Ubuntu, Fedora or Arch. Nothing to do by hand (`docs/desktop.md`).
   Gom is not on the AUR (H, 2026-12-30): Arch is served by Gom's own pacman repository, made by the `repo` workflow, whose
   run the owner approves.
6. The tag is built and sent to Google Play's internal testing by the build machine (`publishProdReleaseBundle`, `docs/android.md`):
   testers' phones update from Play by themselves. What Play shows them is `android/app/src/main/play/release-notes/en-US/default.txt`,
   which the release pull request changes too (at most 500 characters).
7. A release of an Android app that reads or sends the API keeps its contract: copy `requests.json` from the newest folder of
   `tests/contract/` to `tests/contract/<release>/`, change it to what that app sends, and write its `answers.json` with
   `GOM_CONTRACT_RECORD=1 dotnet test --project tests/Gom.Tests --filter-class Gom.Tests.ContractTests`.

## The lowest app release served

`AppReleases.LowestServed` is the oldest Android app the server answers (PLT-37); an older one is told to update. A change
that such an app cannot work with (OPS-11) either keeps the old way beside the new one for a release, or raises this number.
Raise it **only in a deploy made after that app release is installable from Google Play**: `main` reaches staging by itself and
Play takes time, so a number raised earlier locks people out of an app they cannot yet update. The folders of
`tests/contract/` below the number may then be deleted. No test checks the timing.

A server that takes a new field in a request must be out before the app that sends it: some addresses refuse a field they
do not know, so after a rollback (OPS-10) a newer app would be refused.

`AppReleases.LowestLinuxServed` is the same for the Linux app (PLT-43), raised only after that release is in the package
repository. A Linux app that carries its own pages updates when its computer does, maybe weeks later, and `Pages.PageVersion`
does not stop it: an API change it cannot work with keeps the old way or raises this number.

## Which versions are current

The web (the server and its pages) is always the newest release: production runs it, and every open page moves to it. The
Android app carries the same number: every release is built and sent to Google Play too, even when the app's own code has
not changed, so the two stay consistent. Until Play has updated a phone it shows the older number; most of what a release
brings reaches it through the pages at once. Each release's notes on GitHub start with one line saying both, so nobody has
to guess:

    **Versions:** web 1.8.0 (live now) · Android app 1.8.0 (Google Play, internal testing)

The app's version number is the release it was built from. Settings shows both: "Phiên bản v1.3.0 · ứng dụng 1.1.0".
APKs are not attached to releases. The app is installed from Google Play's internal testing, which family and friends join
through its tester list (Gom stays there, not public, for now: `docs/decisions.md`, 2026-12-01). Up to 1.7.2 the owner shared
`gom-<version>.apk` instead; a phone with one of those uninstalls it once before installing from Play, as Play signs with
another key. Staging APKs stay on the build machine.

Between releases, staging may run newer code than its number says: the number moves only with step 2.

## Build `f34314071a8a` cannot be put back

Accepted on 2026-12-25 (OPS-10): do not roll back to it, or to anything older, once a build with account notice kinds stored as
names has run. Roll forward instead. What breaks if it is put back (read from the code; CI saw only the sign-in fail):

- **Account notices.** It writes and compares numbers where the database now holds names. Signing in while another device of the
  person is signed in answers an error; so can changing the password, turning two-step sign-in on or off, and making or using a
  reset link. The cards about the account do not load. The hourly clean-up stops at them, so old known devices and sign-in counts
  stay.
- **Encryption, if it was turned on.** It shows an encrypted message as empty. Editing one fails. It takes readable words into an
  encrypted chat (and files, read from the code), and they stay readable. Recalling an encrypted message leaves its sealed
  bytes stored. It deletes replaced keys and devices where newer builds retire them, and it starts without the check that
  encryption was not turned off.
- **Keys started over while it runs cannot be repaired by rolling forward.** The new account key gets the first key's number
  again. The newer build then gives the person the chat keys sealed under the replaced keys, silently stores none of the new
  ones under those numbers, and answers "not found" to their next start-over (for a person who had started over before).

The upgrade test skips only the signing-in step, only while `PROD_TAG` names this build (`.github/upgrade-test.sh`). With
encryption switched on it checks what is listed here instead of expecting that build to read encrypted messages
(`.github/upgrade-encryption-test.sh`).

## Versions before 4.0.0 cannot be put back once threads or rooms are used

Accepted (OPS-10, `docs/decisions.md`, 2026-12-28): 3.7.0 and older do not know the `thread` conversation kind or the `talk`
notice, and fail when they read one. Roll forward instead.

## What's new

### 4.2.0 (2 January 2027)

Android chat bubbles: a chat can be kept as a floating bubble, chosen chat by chat with Android's own button (#890, #891). It
shows the chat's picture, and Back closes it (#892). Hidden chats have none.

### 4.1.1 (1 January 2027)

Fixes. On Android, senders' pictures are there on going back into a group (#887). A sticker or profile picture a proxy refuses
for its size reads as too large (#886). Friend requests are limited per person (#885). CI now fails a build that stores a name
the version in production may not read (#882).

### 4.1.0 (31 December 2026)

A computer now only shows a linking code and a phone scans it, the other way round from before (#875). Starting is faster:
what is asked is asked once and side by side (#871), the Linux app keeps the server's settings (#873), and a device that holds
its keys draws the chats before the server answers about them (#877). Two or more new sign-ins are one card (#878), and there
is a thirteenth chat background, lì xì (#872). On Android the backgrounds that made scrolling stutter are drawn once (#870),
the app ships a Baseline Profile (#880), and the keyboard no longer covers the sign-in button (#874, #879). The chat list
keeps its title bar on a wide window (#869). Releases no longer carry source maps (#868).

### 4.0.1 (31 December 2026)

Fixes. On Android, a swipe that starts sideways scrolls the chat list instead of sticking, the tabs at the foot leave while
the keyboard is up, and the stickers of a pack being edited fill the row (#861). The Linux app shows moving profile pictures
in lists and headers again: the server answers it at once (#862). An installed app that had already shown such a picture
keeps the old answer until its cache is deleted (`~/.config/Gom/Cache`, with the app quit).
The "+" to add a friend or make a group moves from Contacts to the chat list (#865). The list column has even margins and the
header clock lines up (#864).

### 4.0.0 (30 December 2026)

End-to-end encryption, switched on in production with this release (`docs/operations.md`): one-to-one chats, and groups from
their first encrypted message, with files, edits and reactions; a recovery key and linking a device by QR code. Groups have
threads and audio rooms of up to 6, with one shared screen from a computer or an Android phone. The Android app is native and replaces the web-view
app, under the same id, keeping the sign-in. The Linux app carries its own pages. Also: new sign-in notices, signing out other
devices, a two-step backup code, holds on wrong passwords, reports to the owner, terms of use, and location removed from videos. A sixth colour, Son, the red of Tết (#852, one migration). One bar says there is no
connection (#850), a press that failed without one is told of (#853), and a voice message is one line (#851). On Android: pictures, covers and large pictures kept and
fetched ahead, a page showing its last answer at once (#854), and large files saying what they are (#855).
Major, as the app and operations have something to act on. Encryption cannot be turned off once on. Open pages are made to
reload (`Pages.PageVersion` 6). Version code 40000.

Checked by the owner on staging with a phone: calls, a shared screen, a room, a thread's notification, and the upgrade from the
web-view app with a test key; that found and fixed #817 and #818. On 30 December the changes of that day were tried on the phone, and the first opening of chats,
reported sluggish after one install, was measured there after a reinstall: no frame over 41 ms.

### 3.7.0 (19 December 2026)

Notifications follow what you have read. Reading on one device closes the chat's notification on the person's Android phones by a silent "read" push (#596), and in a
page or app when it next connects (#595); a new message's notification to someone with Gom open waits 5 seconds and is dropped if they read it by then (#596). A recalled
message's notice and a mention added by an edit stay until the chat is opened (#595, #598). A push service or phone that does not answer holds up only its own device,
where it held everyone's notifications and rings for up to 10 seconds (#594). Settings loads its lists without waiting for the notification state, and the image's
stylesheet is minified, 37 to 23 KB compressed (#597). Node 26.15.1 builds it, for a critical `JSON.parse` fix (#593). No migration, no new permission. One new setting,
`Push__HoldSeconds` (5; 0 sends at once). Version code 30700.

Checked: the page's, the browser and the server's tests; on an Android emulator against production, a read elsewhere clearing the notification with the app's process
dead, and a taken-back message's notice staying until the chat was opened; and the owner on production. **Not tried on a device:** a mention added by an edit, the app's
recovery after FCM drops messages, and the 5-second wait.

### 3.6.0 (18 December 2026)

The chat page was restructured (#586, #588-#590): what it draws from says when it changes, so no part asks for a drawing, a message's row is drawn again only when
what it shows has changed (a redraw at 300 messages went from about 47 ms to 9 ms with the processor slowed four times), the composer has its own file, and one part
owns the scrolling (#584). The row of emoji groups and sticker packs stays in view (#587). **Fixed:** more unread messages than were loaded opened a chat part way up,
and typing several lines hid the newest messages (#584); a gap under the last message in the Android app, by turning off the stretch at the chat list's ends (#585; not
reproduced, gone on the owner's phone so far); a forwarded message with "@all" mentioned everyone (#560); hidden words still showed in browser and Android
notifications (#568); a moving picture kept its location and camera data, which pictures stored before this still do (#567); the app sent a call's offer or answer with
no addresses (#574); making the owner account logged their Gom ID (#557). **For the repository:** every test names a requirement line or says why it has none, in all
five test sets (#555-#565, #570-#573, #577-#582), where the chat is scrolled to is tested in Chromium, Firefox and WebKit (#583), and the page tests fail where a message's row, left as it was, would
now draw differently. No migration, no new setting,
no new permission. Version code 30600.

Checked: the page's, the browser and the server's tests; before the release, a two-person run of the chat page in Chrome, Firefox, WebKit and the Android app on an
emulator, and the owner on production on their own phone. **Not tried:** a call after the app's change (#574).

### 3.5.0 (17 December 2026)

The pages moved from lit-html to Preact 11, and lit-html is gone (#525-#534, #536, #539, #540, #542, #544-#552). Nothing is meant to look or work differently;
the page script is 169 kB compressed and the build now fails above 175 kB. **Fixed:** the messages no longer move up when someone starts typing (#537); two
quick taps on "Xong" in "Nhãn dán của tôi" made two packs, and other acts on the moved pages are done once (UX-2); on the owner's storage page, a trim preview that
answered after a choice had changed showed the old counts beside the new choices, and typing "Delete" then trimmed by the new ones (#535). **For the repository:**
the system's requirements are written down in `docs/requirements.md` and tests name the line they check (#522, #523, #543), an upgrade test keeps every person,
conversation and message (#524), and the browser tests pass in any order (#538). No migration, no new setting, no new permission. The Android and Linux apps' own
code is unchanged (version code 30500).

Checked: the page's and the server's tests; the owner on staging and then production. On real devices, since the browser tests play no sound or video and have
no real scrolling or touch: Vietnamese typing with the phone's keyboard open, unread and older messages, a message arriving while reading higher up, swipe to
reply, double tap, a held message, pinch zoom and swiping pictures, video and voice playing as messages arrive, calls both ways with the phone turned during a
shared screen and the floating window, and renaming a group, adding, making a deputy and removing **[stated: H]**.

### 3.4.2 (17 December 2026)

Small fixes to two icons, and new ways to install the Linux app (#511-#520). **Contacts:** the person behind in the tab's icon had only a thin crescent for a
head and looked cut off; both people are whole now. "Add friend" in the + menu gets an icon of its own (it had the same one as "New group"). **Linux app:** a
`pacman` source for Arch-based systems beside the `apt` and `dnf` ones, on the same site and key, and a one-line `install.sh` for all three; a shorter
description in the launcher. No migration, no new setting, no new permission. The Android app's own code is unchanged (version code 30402).

Checked: the page's and the server's tests; the package sources in clean Debian, Ubuntu, Fedora and Arch containers, tampered, unsigned and wrongly keyed ones
refused. Not seen: the new icons on a real phone (rendered pictures only); the Arch source and `install.sh` from the real site (published by the `repo` run
after the release).

### 3.4.1 (17 December 2026)

Fixes (#506, #507, #509). **Android:** every tap showed the app's "Gom is taking a short rest" screen. Cloudflare's Speed Brain makes Chromium, the web view too,
fetch the next page ahead (`Sec-Purpose: prefetch`) and refuses the ones it will not prefetch with 503; the web view reported that as an error of the main
frame. It began when the web fix below stopped hiding those refusals from the app. The app now ignores the errors of a prefetch (`OfflineRules.isPrefetch`); this
reaches phones with the app update (version code 30401). **Web and Linux app:** the "no connection" page flashed for a second after pressing a link, for the
same reason (the service worker answered the refused prefetch with it); the service worker now leaves a prefetch to the browser, asks once more after 0.4 s for
a page that failed or was answered away, and the page says in the console why it was shown. **Settings:** taking back an invite link no longer opens the group
chooser (Settings opened every dialog it had drawn after each update, the chooser's sheet included). No migration, no new setting, no new permission. The Linux
packages and the apt and dnf repository carry 3.4.1 (no change to the app's own code).

Checked: the page's tests (1613), the app's (126, one new, and two deliberate breaks of it); the Android fix on an emulator against the real server (before: a tap
on Contacts showed the rest screen; after: 8 taps over three tabs, three refused prefetches logged and ignored, no screen, empty crash buffer); the service
worker's retry and the prefetch rule in unit tests, and the flash on the real server with a real Chrome (12 of 12 clicks before). Not seen: the web fix in a
real browser after deploy beyond H's word that it is gone; Chrome did not prefetch in a test with a pretend Cloudflare.

### 3.4.0 (17 December 2026)

The Linux desktop app, offline screens on every client, and invite links in the Android app (#473 to #500). **The Linux app** (`desktop/`,
`docs/desktop.md`) is the same pages in an Electron window with a tray, notifications, screen sharing with one app's sound, a call alert with
Mute and Hang up (and `gom-desktop --toggle-mute`), start at sign-in, recovery, a "cannot connect" page and a pasted invite that lands on the
join page; its deb and rpm are attached to this release with `SHA256SUMS`, and Settings tells the person when the server is newer than the app.
**Offline:** one bar across the web window; a "no connection" page with two cases (no network, Gom not answering) and the same tries on the web, in
the Linux app and in the Android app; 502, 503, 504 and 530 count as the server being away; the server closes its sockets with 1012 on a stop. A language
choice at the foot of the sign-in, sign-up, invite, reset and dead-link screens. Calls: on a computer a shared screen fills the call box with the
name and buttons fading over it; a note about what did not work goes by itself after 8 s. A file card on your own message is readable in every colour.
The setup guide and the welcome page point a Linux computer to the download.
**Android:** the app's own "can't reach Gom" screen, and https App Links for `/join/` links (version code 30400). **Before the links open in the app,
the production server needs two settings** (`docs/configuration.md`, "Opening invite links in the Android app"): `AppLinks__AndroidPackage` and
`AppLinks__AndroidFingerprints__0`, the Play app signing key's SHA-256; without them the server answers 404 for the file and links open the browser.
No migration, no new permission. The Linux packages are unsigned and not in an `apt` or `dnf` source yet; the AUR package is written and not uploaded.

Checked: the page's, the server's, the desktop's (176) and the app's tests, with deliberate breaks for each new one; the packages installed and
run in clean Debian 13, Ubuntu 24.04 and 26.04, Fedora 44 and 45 and Arch (CI); the web offline page in real Chrome with a service worker and a
proxy answering 530 (back to the app 13 s after the server returned); the Linux app on Ubuntu 24.04 GNOME Wayland; the Android offline screen and
the `/join/` link on an emulator. Not seen: Android's real App Links check against the live file (needs the deploy and a Play install); Plasma and
Ubuntu 26.04's desktop; typing Vietnamese and the keyring in the Linux app; Safari and Firefox.

### 3.3.2 (15 December 2026)

Fixes and small comforts (#464 to #471), numbered a patch so people get them at once (H); what to try on it is `docs/testing.md`.
Calls: a restart whose offer is lost is offered again until answered (before, the call sat on "Reconnecting" until given up); the screen
stays on while there is a picture or a shared screen; a computer's sound is shared without echo cancelling, noise suppression and
automatic volume, and the sharer is told when it ends; the app makes a dead capture of the phone's sound again. Chat: one "Gỡ" for your
own message; drafts and an unread filter in the list; the list's menu in groups; worded answers to friend requests; a voice speed button;
the day stays in view; a double tap zooms; ↑ edits your last message; the keyboard stays after Send; a sticker answer stays on your side.
No migration, no new setting, no new permission. The Android app moves to 3.3.2 (version code 30302).

Checked: the page's, the server's and the app's tests; the pages in Chrome at phone size; on an Android emulator, a call surviving a
network switch and the screen staying on in a video call but not in a voice call; recordings of shared sound before and after. Not
seen: a shared sound that went silent after about half an hour was not reproduced (55 minutes, old code and new), so its cause is not
proven; the dead phone capture, which the emulator could not be made to cause.

### 3.3.1 (14 December 2026)

Fixes to 3.3.0's screen sharing (#460, #461). On Samsung's One UI in dark mode the second button on a call's notification is white on
white, so neither "Stop sharing" nor "Watch" could be read (seen on a phone). "Stop sharing" now has a notification of its own while
you share; "Watch" is gone, as a tap on the call's notification opens it. The side panel's English "Turn upright" reads "Rotate". No
migration, no new setting, no new permission. The Android app moves to 3.3.1 (version code 30301).

Checked: the app's, the page's and the server's tests. Not seen: the new notification on a Samsung phone.

### 3.3.0 (14 December 2026)

Screen sharing finished for one-to-one calls (#446 to #453; the design is `docs/voice-calls.md`, sections 2e and 2f). The Android app
shares its screen, one app or the whole of it, with what the phone plays mixed into the microphone; muting leaves that sound going. A
phone held sideways shows a shared screen at full height with the buttons in a side panel, in the app and in a browser, which has a
button to turn it where the browser can. A minimised call says when the other side shares. Fixed: the picture no longer flickers, and
stays sharp when sound is shared too (#446). No migration and no new setting. The app asks for one new foreground service type,
`mediaProjection`, which Play wants declared before it takes the upload. The Android app moves to 3.3.0 (version code 30300).

Checked: the page's, the server's and the app's tests; the sideways page in headless Chrome against a local server, with a stand-in for
the shared screen; on an Android 16 emulator, a share from the app watched in Chromium (rotation, each way of stopping, one app and the
whole screen, no floating window, the minimised call's banner), and a shrunk build sharing. Not seen: a real phone, so neither the
phone's sound nor whether muting silences the microphone while it plays; the warning and rotation on Android 12 and 13; a real
orientation lock in a browser; Safari; the relay.

### 3.2.0 (14 December 2026)

Screen sharing in one-to-one calls (#442 to #444; the design is `docs/voice-calls.md`, section 2e). A computer's browser shares a
screen, window or tab, with the computer's sound where the browser gives it; the other side watches on a computer, a phone or the
Android app, with pinch or wheel zoom, cameras still on. One person shares at a time, held by the server, and it is offered only when
every device of the person called can show it. A try that shares nothing is now said in a line, and the person called is told the old
device may be theirs. One migration, `CallScreen`; no new setting. The Android app moves to 3.2.0 (version code 30200).

Checked: the page's and the server's tests; two headless Chrome pages, and Chrome, Firefox and Playwright's WebKit in pairs, against a
local server on one machine (the shared picture a stand-in in Firefox and WebKit); an Android 16 emulator watching a browser's screen
in a call the app placed (both cameras, pinch zoom, sideways, picture-in-picture, stop); the shrunk build's loopback test. Not seen:
the app answering a call and then watching (calls to the emulator stayed "connecting", as they did on the app before this), a real
phone, real tab or computer sound and whether the other person's voice stays out of it, a real screen picker in Firefox or Safari,
the relay, a network change while sharing.

### 3.1.0 (12 December 2026)

One-to-one video calls (#431 to #440; the design is `docs/voice-calls.md`, section 2c). In a friend's chat the camera is a round
button at the top right of a call, on a voice call too: it can be turned on and off at any time, with no new negotiation, so a call
can start as voice and become video and back. 720p, at most 1.5 Mbps; the front or back camera on a phone. Away from the call, the
Android app floats it in picture-in-picture (with mute and end in the window), and on a computer Chrome, Edge and Firefox open a small
floating window with the buttons. A camera another app takes, or one the system refuses, is said in a line and the call goes on with
sound. The chat's call rows and the missed-call words say video when a camera was ever on. One migration, `CallVideo`; no new setting.
The Android app moves to 3.1.0 (version code 30100) and asks for the camera permission, only when a camera is first turned on.

Checked: the page's and the app's tests, real Chrome and Firefox with fake cameras (phone, computer, short and dark windows, every
button of the floating window), an Android 16 emulator against Chrome, and, on production after its deploy, the production app on
the emulator against H's phone, both ways, voice then video, camera on and off. Not seen: front and back cameras (the emulator has
one), the earpiece, headsets, a regular phone call during video, a long call on mobile data, Safari and Chrome on Android. Known and
left, in `docs/voice-calls.md` section 2d: reloading a page during a call can lose the hang-up for up to a minute; a call to the
emulator sometimes stays "connecting" (not seen on phones).

### 3.0.2 (10 December 2026)

The Android app only, for two Google Play warnings (#425): the release build is shrunk and obfuscated by R8, keeping the names
WebRTC's native code looks up, and `androidx.fragment` is 1.9.1. The pages and the server change only by their version number. No
migration and no new setting. The app moves to 3.0.2 (version code 30002). Checked on an emulator with a test call between two
connections inside the app, not with a call between two phones.

### 3.0.1 (10 December 2026)

One small look: on a wide screen the empty pane beside the chat list, before a chat is opened, is the page's paper, as in Contacts
and Settings, not the chat's wall colour. Dark and pure black look as before. No migration and no new setting. The Android app's
code is unchanged since 3.0.0, so the app on Play stays 3.0.0 and gets this through the pages.

### 3.0.0 (10 December 2026)

A complete redesign of the look, and the work around it (#353 to #421): Gom's own colours, shell and screens, stickers for everyone,
Android notifications that answer, message delivery that holds, and a database that keeps more of its own rules. A major release
because everyone's colour is set back (24 colours and 18 gradients became five pairs) and because the 61 migrations are now one, which
**an operator must baseline once** (below). No new setting. The Android app's code changed (#408), so the app on Play moves to 3.0.0
(version code 30000).

**Operators: baseline each database once.** `Initial` makes the schema the 61 old migrations made (checked: identical columns,
defaults, 82 indexes, constraints, the `gom_unaccent` function, extensions and data). A database that is already at the last old
migration (`RulesInTheDatabase`) keeps its tables and swaps its history for one row, just before the first deploy of 3.0.0, or the
migrate job would try to create tables that exist and the web container would not start. The script refuses a database that is not
at the last old migration, and runs in one transaction:

```sql
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "__EFMigrationsHistory" WHERE "MigrationId" = '20261209170331_RulesInTheDatabase') THEN
    RAISE EXCEPTION 'Not at the last old migration (RulesInTheDatabase) yet.';
  END IF;
END $$;
INSERT INTO "__EFMigrationsHistory" ("MigrationId", "ProductVersion")
  SELECT '20261209175836_Initial', "ProductVersion" FROM "__EFMigrationsHistory" ORDER BY "MigrationId" DESC LIMIT 1;
DELETE FROM "__EFMigrationsHistory" WHERE "MigrationId" <> '20261209175836_Initial';
COMMIT;
```

A new database needs nothing. The migrate job then says "No migrations were applied" on a baselined one.

**New**
- The look (#366 to #402, #410, #411): five colour pairs, twelve backgrounds, a new logo and icons, a deeper dark with a depth slider
  (pure black unchanged), Chats, Contacts and Settings as one page with three places at the foot, Contacts as list and detail, Home
  cards for four pins in an order you set (#361, #379), the Notice board row, one "+" menu, and red buttons by how near the act is.
- Per chat, your own colour and background and hidden notification words (#362); delivered ticks and the reader's picture (#365, #391).
- Stickers for everyone (#405 to #407, #414): anyone makes packs from pictures as they are (10 packs of 100), saves a pack from a
  message, and the owner may remove one or make one standard.
- Back closes the open dialog, menu or emoji panel first, in browsers and in the app (#404, #421).
- Android (#408): notifications stack per chat, with Reply and Mark as read inside them. Verified on an emulator on 2026-12-10
  against production with a real push: the notification, Reply reaching the server, Mark as read clearing only what was shown.
- Notification words come in parts with the message's number (#363); a device in use stays signed in (#364).

**Fixed**
- Message delivery: a page catches up after a lost connection, read means the chat is open and the message is on screen, a failed
  send is kept (#353).
- The conversation list read every chat on the server for each person; it now reads the person's own (142 ms and 101,000 page reads
  for 104 chats on a server of 10,000 chats, now 17 ms and 3,900) (#417).
- Sweep fixes (#420): a sender's name is 25 px to tap; an avatar's letter and emoji stay on one line under large text.
- More rules are held by the database (#413, #415, #416, #418): lengths, names, times, a pin or upload in its own conversation,
  readable names for coded values, ended sessions and links swept, the two sticker limits counted under a lock, and a daily check
  that logs a drift. Details in `docs/decisions.md`.

### 2.1.0 (6 December 2026)

A smoother phone slide, a colour and background sheet, and many more colours, gradients and backgrounds (#335 to #339). No
migration and no new setting. The Android app's code is unchanged since 2.0.0 (`git diff v2.0.0 -- android`), so the app on Play
stays 2.0.0 and gets all of this through the pages.

**New**
- A phone's conversation slides in and out by a view transition, as a picture of the page, so nothing lays out each frame and your
  own bubbles keep their fixed gradient; where the browser has no view transitions, or less motion is asked for, it just switches.
  Taps wait about 200 ms while it moves (#335).
- Settings shows colour and background as one row and a sheet with a live preview and three tabs, shared with a conversation's own
  look (#336).
- 24 plain colours and 18 gradients, 18 of them new, with a test that none sinks below 2.2:1 against the dark page (#337).
- 34 backgrounds, 19 of them new (16 tiles and 3 colour washes), the older nine redrawn lighter on a 256 px tile (#338).

### 2.0.0 (6 December 2026)

Friend requests that are told and answered, the fourth whole-repository review's fixes, and fixes from a look through five
years of exploits (#314 to #331). A major release because operators must act:

- `Uploads__Path` is required: the app does not start without it (#315).
- `Calls__Enabled` and `Calls__AppsTakeCalls` no longer exist; calls are always available, and a value still set is ignored (#315).
- A stored two-step key that does not open under `TwoStep__EncryptionKey` stops the app, and a key stored unsealed is no longer taken (#323).
- `Metrics__Port` is new and optional: off unless set (#327). `Uploads__ImageSlots` is now 1 by default (#314).

No migration; install over 1.8 or 1.9. The Android app's own code changed (friend notices, the share rule, the call-description
rule), so a new app is built and sent to Play. Nothing of end-to-end encryption is built: only its design (#328, #332).

**New**
- A friend request is told: a number on the contacts icon, a notice on an open page and a push on every device, none if the
  person asked blocked the asker. It opens as Gom's own person card with Chấp nhận, Từ chối (quiet) and Chặn; accepting tells the
  asker and puts each in the other's list. The Android app shows the same notices (#330, #331).

**Changes**
- Pictures are made one at a time, so a few large photos at once no longer kill the app at 512 MB (#314).
- The announcement channel shows nobody who else is in it; the owner's clearing everywhere leaves it alone unless ticked (#318, #320).
- Two-step keys stored unsealed are no longer taken; a failure the app did not expect is logged as one, with its request's number;
  the start of the app names the release and commit; shared code left the endpoint files and the message endpoints are three
  classes (#321, #323 to #326).
- Metrics for Prometheus on a port of their own (#327).

**Fixes**
- A group role is read again under the group's lock, and counted limits (pins, daily uploads, sign-up and contact caps) hold against
  requests sent together (#316, #317).
- A gradient stays fixed to the screen as a phone's conversation slides in (#319).
- From the exploit look: the Android share accepts only content from other apps, a call's offer or answer must describe one
  sound stream, pictures are judged by their first bytes before they are decoded, SkiaSharp 4.158.1, and CI installs packages
  with `--ignore-scripts` (#329).

### 1.9.0 (4 December 2026)

Profiles: a cover picture, "Giới thiệu", cropping, moving profile pictures and a closer look at pictures (#301 to #312). One
migration, `ProfileCoverAbout`; no new required setting, and no change to the Android app's own code. A reverse proxy must let
`/api/me/avatar`, `/api/me/cover` and `/api/conversations/{id}/avatar` take up to 10 MB (`docs/operations.md`).

**New**
- A cover picture and "Giới thiệu" (200 characters in 5 lines) on a profile, shown on the person's card and in Hồ sơ (#306).
- Profile and group pictures are cropped by the person and keep a large copy; a GIF or moving WebP of at most 1 MB is kept as
  sent. A cover is a still picture. A picture set before this release has only the small square until set again (#304, #306).
- A moving profile or group picture moves wherever it is shown, the small round ones too; where the device asks for less
  motion its first frame stands still, as on the Android app's ringing screen (#311).
- A profile picture, cover or group picture opens large, with one zoom there and on pictures in chats (#310).

**Changes**
- Names, the join note and "Giới thiệu" take joined emoji (#307, carried to `main` by #308).
- On a computer your own message's menu opens leftwards, and one straight bar runs along the top (#301).
- A trim takes what was sent up to and including the chosen day (#303).
- The socket is also taken over HTTP/2's CONNECT, which used to answer 405 (#305).
- Fix: on a phone, a refusal in Settings was drawn out of sight (#309).

### 1.8.1 (3 December 2026)

The privacy policy says more about a server, and leftover upload files are cleaned up (#299). No migration, and no change to
the Android app's own code.

**Changes**
- The privacy policy can say that a service in front of the server can read its traffic (`Site__Proxy`) and how long deleted
  data can stay in backups (`Site__BackupKeepDays`). Each sentence shows only when its setting is set.
- Fix: a delete removes rows first and files after, so a stop or a failed delete in between left files for good. Stored files
  over a day old that no row names are now deleted at start and daily, never when they are more than 20 and more than half of
  all files. **Restore the database and the uploads folder together, before the app starts** (`docs/operations.md`).

### 1.8.0 (2 December 2026)

Sharing into Gom, the licence, taking a reaction back from its card, disbanding in the background, and sealed two-step keys: one
release, with no 1.7.4 before it (#286 to #296).

**Changes**
- Share into Gom, in the Android app only: Gom is listed in other apps' Share sheet for text, pictures, video, voice and files. The
  app copies what was shared, the page asks which conversation, and the words and files land in its message box and tray; nothing
  is sent for you. A share left unused is deleted after 15 minutes, and one made while signed out is offered after signing in.
  There is no web version, and one conversation at a time (#295, #296).
- Taking a reaction back from the "who reacted" card: your own row says "Click to remove" on a computer and "Tap to remove" on a
  phone, and a click or tap removes your reaction and closes the card. Your row is drawn like the others, with the avatar on the
  left (it was first drawn boxed and stacked by an unrelated `.me` rule; found by a sweep in three browsers, #293).
- Disbanding a group ends the request when the group is closed. Its messages and files are deleted in the background, 5,000
  messages at a time, by a service that carries on after a restart.
- A menu of one item no longer shows a scrollbar (its hidden Close button had a minimum size).
- Fix: tapping the play button of a sound in the moment its message turned from sending to sent did nothing; a message now keeps
  its row through confirmation.
- Two-step keys are kept sealed (AES-256-GCM) under a new required setting, `TwoStep__EncryptionKey`: the app does not start
  without it, or with one that does not open the keys already stored. Keys stored raw by 1.7 are sealed at the first start.
  **Before this release is deployed to an environment, that environment needs the setting** (`docs/configuration.md`).
- Licence: the code is now under the GNU Affero General Public License, version 3 or later (it was MIT). Copies other people
  use over a network must offer them their source.
- Behind the scenes: a test that the page and the server agree on the names of 15 record shapes, a test that the first
  "Có gì mới" entry is the release in `VERSION`, `docs/lessons.md`, and the docs brought up to date.

### 1.7.3 (1 December 2026)

Who reacted, a sticker for every emoji, and the first Android app sent to Google Play by the build machine (#282 and this
release's pull request). The app 1.7.3 is the first build uploaded to Play's internal testing by itself.

**Changes**
- See who reacted: beside each reaction, a card names who chose it, with their pictures. On a computer it shows while the
  pointer is over the reaction or the keyboard is on it, and a click still chooses or takes back yours; on a phone a tap
  opens it and a press anywhere else closes it, so on a phone you react from the message's menu or with a double tap.
- A sticker for every emoji: 1,834 (was 432), in the emoji panel's nine groups and order. The stickers are made from the
  emoji list itself and the server accepts exactly the pictures it has, so nothing is kept twice; every sticker already
  sent still draws. The owner's own sticker packs are unchanged.
- Fix: a file with a long name and no spaces made its bubble wider than the screen on a phone, so it was cut off at the
  edge. A bubble is now never wider than its column, and the name is shortened with "…".
- Behind the scenes: the release bundle uploads itself to Play's internal testing (Gradle Play Publisher, with a service
  account allowed only on testing tracks); the docs were swept for what had gone stale.

### 1.7.2 (30 November 2026)

Fixes, from the third whole-repository review of the code (#255 to #265). Web and server changes: the app's page loads them,
so an app built from 1.7.1 does not need a new APK.

**Changes**
- Closing a dialog gives the keyboard back to what opened it (the bell, a name, a button), so Tab goes on from where you
  were instead of from the top of the page (#262).
- A connection the server ends because it is asking for too much, or has too many, now says why, and the page comes back
  by itself later (#262, #263). The server holds at most 2,000 live connections and warns at start when the machine's
  limit on open files is below what it allows (#263).
- Behind the scenes: one place for the lock a conversation takes and for who counts as a usable person, the calls code in
  files of its own (#255 to #258); temporary files an interrupted upload left are removed at start (#261); new tests for
  "delete for me" in search, pins and files, for the sticker files and for sockets under load (#261); the tests run on
  xunit.v3 (#265); Dependabot proposes updates every week (#264); the review's prompt, decisions and notes (#259, #260).

### 1.7.1 (29 November 2026)

Two small looks on a friend's information page (#252). Web changes: the app's page loads them, so `gom-1.7.1.apk` carries the
new version number, not new native code.

**Changes**
- A friend's information page has no foot: Chặn is the last row of its list, red, with a chevron, as a group's ends with
  Rời nhóm. Ẩn trò chuyện and Xóa hội thoại are no longer on that page (the list's long-press menu still has them) (#252).
- Dangerous rows and menu items (Chặn, Rời nhóm, Xóa…) go red under the pointer and the finger instead of the green of the
  others, so they are not tapped by accident; each still asks first (#252).

### 1.7.0 (29 November 2026)

A group has a card of its own, a friend's information looks like a group's, a long press on a phone holds, and dialogs move
(#245 to #249). These are web changes: the app's page loads them, so `gom-1.7.0.apk` carries the new version number, not new
native code.

**Changes**
- A group's header picture or name opens its card (a dialog, a sheet on a phone), as a friend's do; the ⓘ alone opens the
  information panel or page. The card shows the picture and name, the size, the first five members and "Rời nhóm"; the
  leader and deputies also have the camera, a pencil, "Thêm người" and "Quản lý nhóm" (#248).
- A friend's information (and the announcement channel's) has the group's look: round actions, then rows Ảnh, video và
  tệp and Tin nhắn tự xóa; a phone page's foot is rows too (#247).
- A held finger opens a conversation's menu after half a second, in the list and in Contacts, which gets a menu for a
  group (Nhắn tin, Thông tin nhóm, Tắt thông báo, Rời nhóm). The list's menu gains Chặn and Rời nhóm, and a sheet draws no
  "Đóng" (#246).
- The mute and colour dialogs close on a tap outside them; the note on disappearing messages is a small ⓘ popup (#246).
- Dialogs, and the views inside the information panel, come in and go out with the same motion as menus; one spelling,
  "xóa" and "khóa" (#249).

**Fixed**
- The click that ends a hold landed on the sheet's shade and closed the menu the moment the finger lifted (reproduced in
  Chrome with touch emulation; very likely why 1.6.0's long press seemed to do nothing) (#246).

### 1.6.0 (29 November 2026)

A group's information is edited where it is shown, and menus on a phone look like Messenger's (#235 to #240). These are
web changes: the app's page loads them, so `gom-1.6.0.apk` carries the new version number, not new native code.

**Changes**
- A group's name, picture, members, requests and bans are changed in its information panel (beside the thread from 1200
  px, a page below), in small dialogs; the people icon and the page `/groups/{id}` are gone (#237, #238, #239).
- In a one-to-one chat the header's picture opens the person's card, as the name does (#237).
- On a phone every menu is a list sheet with a handle (#235).
- A finger held on a friend, or a right-click, opens a menu with "Nhắn tin" and "Tạo nhóm với …" above "Xóa bạn" and
  "Chặn" (#236).
- The information page slides in and out on a phone, and shows from 900 px, where it had no door (#237).
### 1.5.0 (29 November 2026)

Two looks changed after 1.4.0 (#233). The web side is live on deploy; the Android app needs this build for the call
screen, so `gom-1.5.0.apk` is built.

**Changes**
- A reaction is a small round badge on the corner of its bubble, as Messenger draws it: the left corner on your own
  messages, the right corner on other people's (#233).
- The call screens, on the web and in the app, no longer show the small "Gom" label and logo at the top (#233).

### 1.4.0 (29 November 2026)

Everything from #216 to #231: how a message and its reactions look and answer on a phone, who is typing, mentions, the
owner's announcement channel, and a page in the app that says what changed. The Android app needs nothing new to work
(the pages and the notification words come from the server); `gom-1.4.0.apk` is built so the app's number matches.

**New**
- A reaction sits at its bubble's edge: the left edge on your own messages, the right edge on other people's (#218,
  #226).
- On a phone only: swipe a message to reply (#219) and double tap a message to heart it (#218).
- "Bảo, Mai, Lan và 2 người khác đang nhập…": a line above the message field says who is typing, at most three names;
  it follows the read-receipts switch (#220).
- Mentions: write `@name` or `@all` in a group; the names are lit in the words, the chat list marks a mention, an
  arrow takes you to the first one, and a named member is told even through a mute (never for `@all`, and not if they
  blocked the writer). One migration, `Mentions` (#221, #222).
- The announcement channel, "Thông báo": first in everyone's list, everyone is in it, only the owner writes, everyone
  reads, reacts and may mute it; no replies, only the owner pins, and it cannot be hidden or deleted. One migration,
  `Announcements` (#227, #228).
- "Có gì mới": a page in the app with what changed in each release from 1.0.0 (newest open, older ones folded), and a
  row in Settings under "Tải lại Gom" that names the latest (#229).
- Copying a message says so in a small toast above the message field, and in a group the picture beside someone's
  last message opens their card (#225).

**Changes**
- The stylesheet is built from files in `src/Gom.Web/Styles/` by `npm run build`; `gom.css` is no longer in git. People
  see no difference (#216, #217).
- In Settings, "Mã nguồn và báo lỗi" moved down beside the setup guide and the policy (#229).

### 1.3.0 (28 November 2026)

Everything from #199 to #211: what Google Play's testers need, Gom's new mark, a setup guide, and Gom kept fast and
steady with a long history (measured on a copy with 10 million messages).

**New**
- The owner's page is five parts of Settings (invites, requests to join, members, sticker packs, contact), each with its
  own page and a count on its row; refusing a request asks first; past links fold away (#200).
- An invite link can add whoever joins to one of the owner's groups, and approving a request can too (#201).
- A new account sees a welcome page once: what Gom is, and the way in (#202).
- Groups have a picture of their own, set by the leader or a deputy (#203).
- A sticker pack shows for everyone, or only for the people and in the chats the owner chooses; the server keeps to it
  (#204).
- Gom's new mark: a speech bubble with three dots, on the web and in the Android app (#205).
- Where the code is and where to report a bug, a private way to report a security hole, and the app's version beside the
  site's in Settings (#206).
- A setup guide (`/help`): notifications, the microphone, and on Android the battery, for each kind of device; linked
  from sign-in, joining, the welcome page and Settings (#209).

**Fixes**
- Background names fit their tiles; a 1:1 chat's header shows only the Gom ID; the question before disbanding stands
  where its button was (#199).
- Going to an older message (a quote, a pin, a search result) or an older picture loads in one go: 2,000 messages back
  took 38 s on a slow phone, now under 5 (#208).
- Searching a long conversation for a word it does not have took seconds; now a few hundredths. Unread counts past 99
  show "99+" (#210).
- Trimming old messages no longer holds up sending in those chats, and a group with a long history can be disbanded
  (#211).

### 1.2.1 (28 November 2026)

#196 and #197: fixes only.

**Fixes**
- A message with two to five pictures now shows in Firefox and Safari, and so on iPhones; there it was an empty dot
  (#197).
- A conversation opens at its newest message even when a picture above it loads late: pictures, moving pictures and
  videos keep their place while they load. On a computer a video is as wide as pictures (#197).
- A quote of a message with only a picture, video or file says what it was ("Hình ảnh", "Video", "Tệp"), where it was
  empty, and a tap on any quote goes to the message it answers (#196).

### 1.2.0 (28 November 2026)

Everything from #172 to #193: H's fourteen changes to how Gom looks and works, and the Android app's release build.

**New**
- Voice messages: while there is nothing to send, the microphone takes the send button's place; a tap records up to five
  minutes, with a bin to throw it away.
- Sound files (MP3, AAC, OGG, WAV, FLAC, sound-only MP4) play in the message, with a seek bar; one at a time.
- Two-step sign-in, each person's choice: a 6-digit code from an authenticator app after the password. The owner's reset
  link turns it off; the owner's own lost phone has a server command.
- Disappearing messages: 15 minutes to a week, per conversation; in a group set by the leader and the deputies.
- Sticker packs the owner makes from their own pictures, in everyone's picker after Gom's own.
- Eight gradient colours, your own messages in them as in Messenger.
- The search above the list finds friends (also those never written to) and groups; Contacts shows the five most
  recent, then everyone A–Z. The search through every conversation's messages is gone.
- Each row's ⋯ (members and invites on the owner's page, friends in Contacts) opens the chat list's menu.
- Smoother movement: pages cross-fade, a phone's conversation slides out on back, menus and the info panel close
  animated, tabs fade.
- On a computer, a strip of the conversation's pictures under the picture viewer.
- In the Android app: the ringing screen's buttons higher and closer, with a pulse on Answer, "Cuộc gọi thoại đến",
  and the caller's picture; the page may use the microphone (voice messages).
- Someone's card closes with a tap outside it.
- The Android app's release build for Google Play (not on Play yet).

**Fixes**
- Gom open in a phone's browser no longer rings beside the app for the same call: each browser chooses whether it takes
  calls (Settings › Thông báo), off by default on a phone whose person has the app (#180).
- The privacy page's way back is a button ("Về trang chính"); the accent bar runs straight across the top on a
  computer; the ⓘ button is filled while its panel is open (#177).
- The group page's name box in the site's own style (#188).

### 1.1.0 (27 November 2026)

Everything from #152 to #171: voice calls on the web and in the Android app.

**New**
- Voice calls between friends, one to one, from a chat's header or "Gọi lại" on a missed call. Every device of the person
  called rings for 45 seconds; each call leaves a line in the chat (its length, or missed, declined or busy).
- Calls in the browser, on computers and phones, with a bar that keeps the call going while you read the chat.
- Calls in the Android app: a ringing screen over the lock screen, the speaker, a headset or Bluetooth through Android's
  call system, and a check that the phone lets Gom ring (sleeping apps, full-screen ringing).
- A call goes on through a change of network, and one that cannot connect ends after 30 seconds and says so.
- GIFs from the keyboard in the Android app.
- The release number in Settings.

### 1.0.0 (26 November 2026)

The first release: everything from the first pull request to #150, as production ran it that day.

**New**
- Accounts: joining by invite, or by asking and being approved by the owner; friends and blocking; profile pictures;
  Vietnamese, or English as each person's choice; deleting your own account.
- Chat: one-to-one and group conversations with live delivery and offline sending; replies, forwarding, pins, reactions,
  editing, taking a message back, delete for me, read receipts.
- Groups: roles, removal, approval to join, bans.
- Media: pictures and files; videos made smaller on the sending device (up to 45 MB); moving pictures (GIFs); emoji and 432
  stickers in eleven packs.
- Search as you type, in one conversation or all of them.
- Each conversation's menu: pin to the top, mark unread, hide, delete for yourself; mute for a while or until turned back on.
- Sixteen colours, fifteen backgrounds and pure black, per person or per conversation.
- Notifications in browsers (Web Push), at three levels: the words, only the name, or nothing.
- Settings as a menu with an address per part; open pages move to a new version by themselves, keeping what was typed.
- For the owner: a storage page that trims old pictures, files and messages; requests to join; contact messages from the
  privacy page.
- The groundwork for voice calls (not usable yet): the server's call steps, call lines in the chat, relay logins and phone
  wake-ups.
- The Android app (not on Google Play yet): Gom in a web view, with notifications through Firebase Cloud Messaging.

**Fixes**
- The image build's start-up crash: the database connection no longer tries Kerberos encryption (#148).
