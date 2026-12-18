# Voice calls: the plan

Written 2026-11-25 from a discussion with H, before any code. It is what the next sessions build from. Claims are
marked **[verified]** (seen in the code, a primary source or real output this session), **[stated]** (a source or a
person said so; which is given), or **[inferred]** (reasoned, not tried). Facts about other products are as of
November 2026 and should be checked again if this is picked up much later.

**Status (2026-12-01):** this was written as a plan. What it plans for the server (calls, the relay, FCM), the calls on
the web and the app's own calls is built, and since 2026-12-01 the Play listing and declarations are filled in and the app is on Play's internal testing. Sections 5 and 7 are the plan as it was written, not what is left to do; where this file and
`decisions.md` or the code differ, they are right. The settings are in `docs/configuration.md`.

## 1. Why, and the shape chosen

Voice calls are what keeps Gom from replacing Zalo as a daily app [stated: H]. About 95% of the people using Gom are on
Android, all on Android 12 or newer, mostly Samsung phones [stated: H].

A web page cannot make calls work like a phone's:

- **iPhone (Home Screen web app):** iOS mutes the microphone while the app is not on screen; one test on iOS 18.6,
  November 2026 [stated: roumail/webrtc-reprex]. An incoming call can only be an ordinary notification; ringing over
  the lock screen needs CallKit, which is native only.
- **Android (Chrome, installed or not):** the microphone stops about 5 seconds after the page goes to the background
  (Chromium issue 374374232, open) [stated]. The usual fix is a native foreground service.
- **"Incoming call" notifications for web apps** (a ringtone, answer and decline buttons) exist only as an origin
  trial in Edge 140+ on Windows; MDN's compatibility data has no entry for it [verified: browser-compat-data].
- **No web-only layer gets around this:** muting the microphone of a background browser is the operating system's
  privacy rule, and only native code the system trusts (Telecom on Android, CallKit on iOS) is exempt.

**Chosen (H, 2026-11-25): a small native Android app, "option B".**

- The app is a Kotlin shell around the Gom web app: chat, groups, stickers and settings stay the web code, shown in a
  web view. Nothing of the interface is written twice.
- **Calls are native:** Jetpack `core-telecom` registers each call with Android's own call system (microphone,
  earpiece, speaker, Bluetooth, the system call controls, holding for a regular phone call), a native WebRTC library
  carries the audio, and FCM wakes the phone for an incoming call with a full-screen ringing screen.
- **Rejected:** a call inside the web view ("option A": unproven with the screen off, and Chrome's web view has no
  audio routing, so no earpiece or Bluetooth choice); a Trusted Web Activity (Chrome's limits apply); React Native,
  Flutter or Compose Multiplatform (a rewrite of the interface, a weaker web version, and calls still need native code
  per platform; Compose Multiplatform's web target is Beta [stated: Kotlin docs]); a fully native app (three codebases).
- **The web version stays** for iPhone and computers. Calls come to it now, before the app's, working only while Gom is open
  (section 2b; H, 2026-11-26).

Version 1 is **1:1 voice calls between friends**. Not in version 1: group calls (they need a media server, an SFU),
video, recording, iPhone native.

## 2. Decisions (agreed with H on 2026-11-25)

**Behaviour**

1. Only friends can call each other, 1:1. Group members who are not friends cannot.
2. Ringing lasts **45 seconds**, then the call is missed. A server setting (`Calls:RingSeconds`), changeable without a
   build. For comparison: WhatsApp about 45 to 60 seconds, Telegram rings with no limit (a 30-second limit is an open
   request), Zalo not found [stated: a third-party guide and Telegram's bug tracker].
3. No limit on how long a call lasts.
4. A second incoming call while in a call: the caller hears "busy"; it is a missed call for the person called.
5. A regular phone call arriving during a Gom call: Android's call system holds or ends it, its default.
6. Each call leaves a row in the chat: "Cuộc gọi thoại · 3:05", "Cuộc gọi nhỡ", "Đã từ chối", "Máy bận". A missed call
   counts as unread and is notified.
7. **A muted chat still rings for calls** [H]. Mute is for messages.
8. The notification privacy setting is followed on the lock screen: with "nothing", the ringing screen says "Cuộc gọi
   đến" without the name, and the name shows once unlocked (Android's public version of a notification).
9. Decline with a quick message ("Gọi lại sau"): later, not version 1.
10. The call screens (incoming, in call) are native, so they work over the lock screen.
11. A person on several devices is rung on all of them. Answering on one stops the others ("answered elsewhere");
    declining on one declines everywhere; the caller hanging up stops all of them, including a phone ringing from a
    push.
12. A network change during a call (Wi-Fi to mobile data) is survived with an ICE restart. Must-have in version 1;
    Cloudflare also recommends it because its maintenance can interrupt relayed connections [stated: Cloudflare docs].
13. Stored about a call: who, when, how long, and how it ended (answered, missed, declined, busy, failed). No audio, no
    quality statistics.

**Server**

14. Call steps (call, accept, decline, hang up, connection details) are **REST requests**, with the Origin check, and
    reach the other side as socket frames. This keeps the existing rule: sending is REST, the socket only takes "sync"
    [verified: `SocketEndpoint.cs`].
15. The server keeps each call's state and checks friendship (and that neither has blocked the other) at every step.
16. A block, an unfriend, an account deletion, a session sign-out or revoke ends a call in progress. Account deletion
    and the owner's message trim also remove call records.
17. If the server restarts during a call, the call goes on (the audio is phone to phone); the record is written when
    the call ends.
18. Calling attempts are rate-limited, reusing `SendLimiter`.
19. The call protocol carries a version number from the start; the server accepts the current and the previous
    version, since the app and the server are updated at different times.
20. The whole feature sits behind a configuration switch, off by default, until it works end to end.

**Relay (TURN)**

21. **Cloudflare Realtime TURN.** A relay must take traffic from the internet; a managed one means no extra server to
    run, open or patch, and Gom's server only makes outgoing HTTPS calls to it. A small rented server with coturn is the
    fallback if Cloudflare is ever unwanted.
22. **TURN logins last 3 hours** [H: some family calls are long]. A longer call gets a fresh login mid-call
    (`setConfiguration()` and an ICE restart), without hanging up. Logins are issued only when a call really starts
    (the caller when dialling, the person called when answering) and revoked when it ends.
23. Each login is tagged with an opaque ID (a keyed hash of the user's ID), never a name or Gom ID.
24. If Cloudflare does not answer, the call tries a direct connection only (STUN) and says so if that fails.

**Phone wake-up (FCM)**

25. **Firebase Cloud Messaging** wakes the phone for a call. A device's FCM token is registered next to its Web Push
    subscription, tied to the session like it.
26. The call push carries only a call ID; the app fetches the rest. It is high priority and **expires with the
    ringing** (FCM `ttl` about 45 seconds), so a late push never rings. A "cancel" push stops a phone that is ringing.
27. Every high-priority push must show a notification at once, or FCM lowers the app's priority (judged over the last
    7 days) [stated: Firebase docs]. A call push always shows the call.

**Android app**

28. Plain Kotlin, Jetpack Compose for the native screens, in an `android/` folder of this repository; CI builds it.
    Code in English, screens in Vietnamese, configuration from the build or the server, no hardcoded hosts.
29. Minimum Android 12 (API 31) [H: the family's phones]. `core-telecom`'s `CallsManager` needs API 26 or newer
    [verified: its reference page].
30. A phoneCall foreground service started through self-managed Telecom. Two calling SDKs report that a
    microphone-type service started from the background is refused on Android 14 to 16 and the other side hears
    silence; the phoneCall type through Telecom avoids it [stated: twilio_voice #297, Rocket.Chat #7233].
31. The web view loads only Gom's own origin; other links open in the browser. The bridge between page and Kotlin
    (androidx.webkit `WebMessageListener`) answers Gom's origin only, and carries only: the app is installed, start a
    call, the FCM token.
32. The native call code uses the web view's session (Android's `CookieManager`), so there is no second sign-in.
33. The app opens its own socket only during a call; otherwise FCM wakes it. Up to 5 sockets per person are allowed
    [verified: `MaxSocketsPerUser`], so this fits.
34. WebRTC library: Google no longer publishes a ready-made Android build. Candidates: GetStream's
    `stream-webrtc-android` (latest 1.3.9 or 1.3.10, sources disagree) and `io.github.webrtc-sdk` (last release
    6 September 2026). Choose by checking Maven Central for the newest release and the licence.
35. Samsung puts apps to sleep ("Sleeping apps", "Deep sleeping apps"). The app shows a short guide to "Never sleeping
    apps" when calls might be missed [stated: known Samsung behaviour; to confirm on a test phone].
36. Firebase's `google-services.json` is never committed: CI writes it from a stored secret.
37. No crash-reporting library at first; Play Console's own crash list is used.

**Play and publishing**

38. H has a Google Play developer account (personal, US$25 once) [stated: H, 2026-11-25]. First the **internal
    testing** track for family and friends (testers by email, installs and updates from the Play Store). A public
    release needs a closed test with 12 testers for 14 days, for personal accounts made after 13 November 2023
    [verified: Play Console Help].
39. Play App Signing: Google holds the signing key; H keeps the upload key, never in the repository.
40. A public privacy policy page at **`/privacy`**, in Vietnamese and English (the page's language, as every page) [H, 2026-11-26; first planned in Vietnamese only], linked from Settings and from sign-in. Play requires one, naming who is behind the app and a way to ask about privacy: the name comes from configuration (`Site__Operator`), the way to ask is a contact form.
41. Play declarations to prepare: Data safety; the phoneCall foreground service with a short video; the full-screen
    notification permission (a calling app keeps it; Android 14+ grants it by default and the Play Store removes it
    from apps that are not calling or alarm apps [verified: AOSP docs]); the target Android version Play requires each
    year (this year's deadline was 31 August 2026 [stated: Play policy pages]). In-app account deletion already exists.

**Later, for calls in the web version**

42. `Permissions-Policy` said `microphone=()`, which blocked the microphone on every Gom page. Web calls needed
    `microphone=(self)`, and it is that now [verified: `SecurityHeaders.cs`, 2026-12-01].

**Messages in the app (added 2026-11-25)**

43. A web view has no Web Push, so in the app new messages also come by FCM. The push carries only the conversation and
    the message's IDs; the app fetches the words over HTTPS with its session and builds the notification itself, so
    Google never sees them, and the device's notification level still applies.
44. A device that registers for FCM stops its Web Push, so nothing arrives twice. The web half (the words in a
    notification) is built first, for browsers; this half comes with the app.

## 2b. Calls on the web (agreed with H on 2026-11-26)

H asked for web calls alongside the app. One call written in the page could also serve the app, with Kotlin keeping only what
Android demands (the wake-up and full-screen ringing, Telecom, the phoneCall foreground service, the sound route). One open-source
project showed a call in an app's web view under Telecom staying up five minutes with the screen off in Doze, on an Android 16
emulator only (no real microphone, earpiece or Bluetooth) [stated: selfhost-unihub pull request 164, 22 November 2026]; whether
a web view's call follows `setCommunicationDevice` is not known. So web calls come first, and a test on a Samsung phone decides
the app's way.

1. A person can be called while one of their pages that takes calls is open: the page says so as its socket connects
   (`/ws?calls=1`, keeping the socket's rule of taking only "sync"). The app's FCM registration stops counting until the app
   takes calls; until then the app's web view says nothing, shows no call button and ignores incoming calls (it has no
   microphone permission). A closed tab does not ring; the missed-call notification still comes.
2. Every page of the person that takes calls rings (decision 11): answering on one stops the others.
3. Browsers on phones too, iPhone included; the call says "Giữ Gom trên màn hình trong lúc gọi", since a browser in the
   background loses the microphone.
4. `Permissions-Policy` becomes `microphone=(self)` (decision 42).
5. Only the chat page takes calls; Settings, Friends and the others are pages of their own, so going to one
   ends a call. During a call the page's own update waits, leaving asks first (the browser's question), and a page closed
   anyway hangs up on its way out so the other side is not left waiting.
6. A ring made in the page (Web Audio, no sound file) and the tab's title; if the browser blocks the sound until the person has
   touched the page, the ringing screen is still there.
7. Each offer and answer waits up to 3 s for its addresses, then goes with what it has (no trickle ICE, as agreed in 2a). The app never sends a first one with none at all (CAL-10): it makes it up to three times on a new connection, then the call fails on that phone; an answer that fails leaves the call ringing on the others.
8. After a network change only the caller restarts the connection (`restartIce()` and a new offer through `/sdp`), when it
   stays down about 2 s or fails, so the two never offer at once. An offer that cannot be sent is made again at the next check
   (every 5 s); one that was sent and has no answer after 15 s is taken as lost, and another is made. This goes on until the answer
   is in, also when the caller's own side is connected again: the other side may not be.
9. At 2 h 50 min the page asks for a fresh relay login, applies it and restarts (decision 22).
10. A microphone refused: "Gom cần micro để gọi" with how to allow it; the call does not start, or a ringing one is declined.
11. With no relay set up, a direct connection only (decision 24); if that fails, "Không kết nối được". An answered call that
    has not connected after 30 s (`CONNECT_MS`) ends the same way and is hung up, rather than "connecting" for ever (a network
    whose NAT blocks direct paths, with no relay reached: seen on a full-tunnel VPN, 2026-11-26). The app writes the kinds of
    address each side offered and the pair it chose to the phone's log (`adb logcat -s GomCall`), never the addresses.
12. The screens: one row of three in a call (speaker, end, mic; the web has no speaker choice), a minimise arrow, and the call
    bar across the top of the chat page (name, time, a crossed mic when muted, a red end button; a tap brings the call back).
    Someone calling can minimise while it rings; an incoming call comes full size. Rule 16 of `design/design-notes.md`,
    screens 21 to 35.
13. In the app later, if its calls run in the web view, the same bar inside it; outside the app, Android's own ongoing-call
    notification.

Not known yet: whether Chrome and Samsung Internet on Android play a web call through the earpiece or the speaker.

## 2c. Video (agreed with H on 2026-12-11)

One-to-one only. The server, the page and the app are built. **[verified: 2026-12-11]**: calls between two Chrome pages on a local server, and between
the app on an Android 16 emulator and Chrome, voice and video, from either side, over the lock screen, floating, and in a build
shrunk as Play's is; fake cameras, no relay. **Not tried:** a real phone's camera and sound routes, Safari, front and back cameras
(the emulator has one).

1. Either side turns their own camera on or off at any time, with no accept step (only friends can call). A camera never comes on
   because the other side's did. A call can be started with the camera on; answering such a call turns yours on; a refused camera
   leaves the call as voice.
2. A call that may carry a picture has a video stream from its first offer, empty until a camera goes on, so no new offer or answer is
   needed. This matters because only the caller ever sends a mid-call offer. Toggling this way was tried between two Chrome pages, two
   Firefox pages, and the app on an Android 16 emulator with Chrome, in both directions **[verified: 2026-12-11; no real camera, relay
   or Safari]**.
3. It may carry one only when every device that would ring takes video: a page says `calls=2` on its socket, the app says `video` as it
   registers. The caller hears it with the relay login (`video`), before making the offer. One old signed-in phone keeps its person to
   voice until it is updated or signed out.
4. `POST /api/calls/{id}/camera` `{on}` tells the other side's device by a `camera` frame; the call as read carries `peerCamera` for a
   device that missed it, and `video`.
5. The line in the chat says video when a camera was ever on; so do the ringing and missed-call words.
6. Tucked away, the sound goes on. At a computer your camera stays on (another tab, the call as a bar, which shows a camera);
   in a phone's browser it pauses. The app floats a video call in picture-in-picture with the camera on (H, 2026-12-11, replacing
   "leaving pauses the camera"); at a computer a small floating window comes next.
7. The screens (agreed on a mockup, 2026-12-11): your camera is a round button at the top right, on a voice call too, crossed out
   while off; front or back appears beside it on a phone. The bottom row is as before. Your picture is small under those buttons; theirs
   fills the call. Ringing a video call, the same button turns your camera off before you answer. The camera code is
   `Scripts/calls/video.ts`.
8. 720p, at most 1.5 Mbps. In the app, the call is marked as video in Telecom (`requestCallType`) while either camera is on; the front or
   back camera can be switched.

## 2d. Video: what was found, and what is not tried (2026-12-11)

The server, page and app parts are merged; nothing is released. Test on a real phone and computer after the next deploy. The
numbers are for reference in the work that follows.

### Found while building

- **A camera needs no new offer** when the stream is there from the first one: tried between Chrome pages, Firefox pages, and the app
  with Chrome, both directions **[verified]**.
- **A ringing notification posted again drops its banner over the call screen** and takes the next tap at the top (the camera
  button). Fixed: it is posted again only when what it shows changes, and alerts once **[verified: emulator]**.
- **Incoming calls often stay "connecting" on the emulator**, with no STUN or relay set up. The app built without any video did the
  same, 3 of 4 times, so video did not cause it. It mostly, not always, goes with an answer first made with no address and made again
  (`WebRtcMedia.withAddresses`) **[verified; the cause is not known]**. WebRTC's Android network watch lives only while a connection
  exists, which is why a first gathering can be empty [stated: a react-native-webrtc and a stream-video-js change]. Calls worked on
  real phones on 3.0.2 [stated: H].
- **The loopback screen cannot judge video**: unshrunk it counts one frame in ten seconds. A real call is the test for a shrunk build.

### Fixed and checked since (2026-12-11, later the same day)

Fixed: a picture of another shape is shown whole, with black around it in the app (22); the floating window takes the camera's
shape (23); a camera that stops or is taken says so (12, 17); the page asks for the call again after its socket comes back (18);
front/back only with two cameras (2); the loudspeaker taken for a picture goes back (13); a short window fits end and answer and
Tab stays in the call screen (19); a computer has a floating window (24); a second tab stops ringing when the first answers; the
app's floating mute icon was invisible (Android's drawable reader needs an arc's flags apart; a test checks it).

Checked **[verified]**: two Chrome pages and Firefox with Chrome, on a local server; the app on an Android 16 emulator calling
Chrome, with the floating window's mute, end, expand, close and swipe, the notification's Hang Up and return, Back, screen off,
landscape, a small screen, dark Vietnamese, the camera refused, the camera app taking the camera, a peer who cannot take video;
Chrome calling the app: the ringing banner, decline, camera off while ringing.

### Known, not fixed

- **Reloading the page during a call sometimes loses the hang-up** (headless Chrome: the page sends it, the server never gets it,
  about one reload in three or more). The other side shows "reconnecting" and gives up after a minute. Older than video; not tried in
  a desktop or phone browser.
- **Incoming calls on the emulator stay "connecting"**, as above; unchanged.

### Not tried

1. A real phone: camera both ways, front and back, sound (no test listened), earpiece, wired and Bluetooth headsets, heat and
   battery, a long background call, Samsung's battery saving.
2. The relay, mobile data, a network switch, a weak network, a real push, a very long call.
3. A regular phone call during video (the emulator's test call showed nothing). Android's own call screens. Android 12 to 15.
4. Safari (iPhone, Home Screen app, Mac), Chrome on Android, Edge; Chrome opening the floating window by itself.

Before a release: Play's Data safety form and the camera permission; `/help`'s guide, "Có gì mới" words and the mockups; the
version number and notes. Decided (H): chat bubbles for messages after video is released; no floating bubble for voice calls.

## 2e. Screen sharing in 1:1 calls (agreed with H on 2026-12-13)

**Why:** showing the other person something on your computer while talking. Not in this version: sharing from a phone, rooms, drawing on
the shared screen, recording. Built on 2026-12-13, released in 3.2.0.

1. A computer's browser can share; its button takes the empty left place in the bottom row. Phones and the app only watch. Sharing from
   the Android app comes later.
2. One person shares at a time. The server holds who; a second try is refused and says who is sharing
   (`POST /api/calls/{id}/screen` `{on}`, a `screen` frame to the other device, `peerScreen` on the call as read).
3. The camera stays as it is. The screen is a second video stream, in the first offer, empty until sharing starts, so no new offer is
   needed. (Rejected: drawing the camera into the screen picture, since browsers slow drawing in a hidden tab and Gom's tab is usually
   hidden while sharing.)
4. It is offered only when every device that would ring can show it: a page says `calls=3`, the app says so as it registers. Otherwise
   the call is as today, and the button is off with the reason. Only the devices of the person called are checked, so that person is
   told the old device may be one of theirs.
5. An offer or answer may then describe one sound stream, the camera and the screen, and nothing else.
6. Computer sound, when the browser's picker gives it, is mixed into the microphone's audio. Muting the microphone leaves it playing.
   It is captured unprocessed (no echo cancelling, noise suppression or automatic volume, which are for a voice), and the
   sharer is told if it ends by itself.
   It is sent at up to 96 kbit/s while sharing. (Rejected: a second sound stream, which is better quality but changes the server's
   check, the app and both players.)
7. The caller's own voice must not come back to them: the page asks the browser to leave Gom's sound out of the capture, and where the
   browser cannot, offers a tab's sound only.
8. The screen is sent at up to 2.5 Mbit/s, and the sharer's camera drops to 0.5 Mbit/s meanwhile. Sharp text comes first, with sound
   or without, so a shared film may be choppy. (Until 2026-12-14, sharing with sound put smooth motion first; the browser then lowered
   the resolution and a shared tab, whose sound is ticked by default, was blurry.)
9. The viewer sees the screen whole, unmirrored, with pinch zoom on a phone. On a computer the card grows and the cameras sit in a
   column beside it; on a phone they sit below it.
10. A try that shares nothing (the picker closed, or the browser refusing: the two look the same to a page) is said in a line.
    Minimising or switching windows keeps sharing. The browser's own "stop sharing" ends it too. So does the end of the call.
11. The call's line in the chat does not change.

**Limits:** the server controls who may share, but the media goes between the two devices and it cannot inspect it. A page shows the
second stream only while the server says the other side is sharing.

**Code:** the page's half is a new `Scripts/calls/screen.ts`. The app must tell the two video streams apart: today it takes any video
track as the other person's camera (`WebRtcMedia.onAddTrack`).

**As built, beyond the rules above:** an offer or answer may now be 40,000 characters (was 20,000: headless Chrome gave 7,163 with one
video stream and 12,124 with two, before any relay address). In the app, a phone held sideways puts the cameras beside the screen, and a
shared screen moves the sound to the speaker, as a camera does. **[verified: 2026-12-13]** two headless Chrome pages against a local
server: the screen arrives, a second sharer is refused by name, both cameras run alongside. **Not tried:** real tab or computer sound and
whether the other person's voice stays out of it, a real browser picker, Firefox or Safari as the sharer, the relay, a network change
while sharing, a real phone.

**Tests:** server tests for the third stream, the old-device case, the second sharer and clean-up; page tests with stand-ins; then two
real browsers, and the app on the emulator.

**Pull requests:** server, then page, then app. Released together.

## 2f. Screen sharing from the app, and watching sideways (agreed with H on 2026-12-14)

**Why:** finish screen sharing before chat bubbles: share from a phone, watch a shared screen properly on a phone held sideways,
and never lose sight of a shared screen while in a call. Not in this version: sharing from a phone's browser (none can capture the
screen), a floating window in a phone's browser, rooms, drawing on the screen, recording. All of it is released together as 3.3.0,
with the 2026-12-14 fix (no flicker, sharp with sound) listed in the notes and in "Có gì mới".

### Watching sideways (browser on a phone, and the app)

1. It applies only while their screen is shown, on a phone held sideways. A computer is unchanged, and so is a call with cameras only.
   Today a wide phone gets the computer's card: at 915×412 the screen is drawn 280×157, smaller than upright.
2. The screen takes the full height. A panel on the right, 136 px wide, on a dark ground with an edge line, always visible (nothing
   hides on a tap). From the top:
   - minimise (an arrow, as today) beside their name and the time;
   - their camera, taking the height that is left (their avatar while their camera is off), with yours small in its corner while
     yours is on;
   - two columns of round 48 px buttons with their words: Máy ảnh, Loa ngoài (app only), Tắt mic, Xoay dọc; a button left alone on
     its row sits in the middle; a button that is on turns white;
   - Kết thúc, a red button across the panel.
3. Front or back works the same upright and sideways, as today: the same button, there only while your camera is on and the
   phone has two, next to your own picture (upright at the top right, sideways on the cameras in the panel). What is otherwise
   said above the buttons (the network changing, the camera refused or stopped) lies over the bottom of the screen.
4. Upright, a button above the controls says "Xoay ngang". It turns the screen even when the phone's rotation is locked. The turn is
   let go when their screen goes, the call is minimised or the call ends. The app asks Android for the orientation; a browser goes
   full screen and locks it, and where it cannot (iPhone Safari) there is no button and the person turns the phone.

### Sharing from the app

1. "Chia sẻ" is a fourth button in the bottom row: speaker, share, mute, end. It is off, with the reason, when a device cannot show a
   screen or the other side is sharing. While you share it reads "Dừng".
2. Before Android 15, Gom asks first: "Thông báo hiện trên màn hình cũng được chia sẻ." (Hủy, Tiếp tục). From Android 15 the system
   hides notification content and password typing from the viewer, so Gom does not ask.
3. Android's own question follows, every time, offering one app or the whole screen.
4. Once sharing, Gom stays on the call screen, as Discord does (H, 2026-12-14, replacing "go to the home screen"). With one app,
   Android brings that app forward; with the whole screen, the other side sees what you see, so you switch to what you want shown.
5. No floating window while you share, since it would be captured. A notification of its own says "Đang chia sẻ màn hình" and has
   "Dừng chia sẻ": Samsung's One UI draws a second button on a call's notification white on white in dark mode (H, 2026-12-14). It is
   public and names nobody: Android blanks another one, button and all, while the whole screen is shared.
6. Sharing stops from the button, the notification, Android's status bar chip, a locked screen (Android does this) or the end of
   the call. Each tells the server.
7. Your camera pauses while Gom is off screen, as today. The sound goes to the speaker, as for a picture, and the screen is not
   turned off by the earpiece sensor.
8. Sent as a computer sends it: sharp first, at most 2.5 Mbit/s (about 1.1 GB an hour at most). The capture's longer side is at most
   1920, and follows a turned phone.
9. The phone's sound goes with it, always, with no switch: only what Android lets another app capture (media, games and unnamed
   sounds, from apps that allow it), never a call's voice. Muting the microphone leaves it playing. Sent at up to 96 kbit/s.

### A shared screen while the call is minimised

1. Browser: the call's bar says "… đang chia sẻ màn hình" with "Xem"; a tap opens the call.
2. App: the call's notification says the same and "Chạm để xem", and alerts once for each share. It has no button of its own for
   this: Samsung's One UI draws a second button on a call's notification white on white in dark mode (H, 2026-12-14).
   This covers a voice call minimised before the share began, which has no floating window and cannot open one from behind.
3. A floating window that is already open shows the screen, as today.
4. Rooms, when built, keep this rule: the floating window of anyone in a room shows its shared screen.

### Code

- **Server:** no change. `POST /api/calls/{id}/screen` takes any device in the call, and the stream is offered only when the devices
  called can show one.
- **Page:** the sideways panel is its own template and style part; `calls/call.ts` gets no longer than it must. Sideways is a coarse
  pointer and landscape, not a width. Colours are tokens.
- **App:** the second video stream becomes send and receive, set before an answer is made. `ScreenCapturerAndroid` (it registers the
  stop callback and resizes the display itself) is given the permission's result; `onCapturedContentResize` (Android 14 and later) and a display listener (all versions) change its format. The
  call service adds the `mediaProjection` type after the permission, with `FOREGROUND_SERVICE_MEDIA_PROJECTION` in the manifest.
- **Phone sound:** `AudioPlaybackCaptureConfiguration`, mixed into the microphone in the audio module's buffer callback. Muting moves
  from `track.setEnabled` to the module's microphone mute, which empties the microphone before the mix.
- **Play:** the new service type needs a declaration with a use case, a description and a video of starting a share (H).

### Settled on an emulator (Android 16, 2026-12-14)

- A running `phoneCall|microphone` service may add `mediaProjection` after the permission.
- With one app, Android brings the chosen app forward; going to the home screen was then stopped only by Android's block on
  starting activities, and choosing Gom itself left the other side with black. So Gom goes nowhere (rule 4).

### As built (2026-12-14)

- While a call's notification shows, some Androids (the Android 16 emulator; not H's Samsung) keep the status bar and the app
  cannot hide it: sideways the panel stands under it, and the clock lies over the picture's corner.
- In the browser the upright button only ever reads "Xoay ngang": sideways shows the panel, which has "Xoay dọc".
- The app uses its own screen paddings read while drawing (`SafeArea.kt`): Compose's padding did not measure again after a turn.
- On a very short screen the panel scrolls, with "Kết thúc" below.

**Not verified:** a real phone's capture and sound; what the audio processing does to music mixed into the microphone; the mute
above was read in the library's m150 source, not tried; iPhone Safari full screen; that Play needs no change to Data safety.

**Tests:** page tests with stand-ins for turning and the minimised bar; the sideways layout in a real browser at 915×412 and 800×360;
app unit tests with the call fakes; on the emulator, a share started from the app and watched in a browser; then a real phone.

**Pull requests:** sideways in the browser, sideways in the app, sharing the picture, phone sound, the minimised call. `/help`,
"Có gì mới", `docs/releases.md` and the Play notes go in the release pull request.

## 2g. Calls on a computer, and in the Linux app (2026-12-16)

- **The call window on a computer** (from 900 px wide, with a pointer) gives a shared screen the whole call box, 16:9 kept, with the name and
  the buttons over it on a shade; they fade after 3 s without the pointer or a key and come back at the next one (`CONTROLS_MS`, `data-idle`
  in `calls/call.ts`). A phone, a tablet and a phone on its side keep the room above and below as before. A line about something that did
  not work (a screen picker closed, nothing shared) goes by itself after 8 s (`NOTE_MS`).
- **In the Linux app** the page tells the app how the call stands (`{t:'call', s, name, video, muted}`) and the app asks the page to do what its
  own buttons do (`{t:'call', do}`). A ring while the window is not in front is a notification that stays until the call is answered,
  declined or over, with Answer and Decline, silent because the page rings itself; while a call is on the tray has Mute and Hang up, and
  `gom-desktop --toggle-mute` (a key the person binds) presses Mute. Details and what was seen on a real desktop: `docs/desktop.md`.
- Not tried: the alert on Plasma and on Ubuntu 26.04's desktop; a call over a Linux app's resume from sleep beyond the page's own
  watchdog (it catches it within a second on a stand-in page).

## 3. Cloudflare TURN, the facts (docs updated June to November 2026 [verified: developers.cloudflare.com])

- **Price:** $0.05 per GB, counting only what Cloudflare sends to the phones; the first 1,000 GB a month free, shared
  with their SFU. STUN (`stun.cloudflare.com`) free and unlimited. Self-serve billing is by card. A voice call relayed
  for an hour is about 30 to 50 MB in all [inferred: typical voice bit rates], so a family stays inside the free tier.
- **Setup:** a TURN key made in the dashboard (Realtime; the address still says `calls`). Its ID and API token are
  Gom's configuration, never the repository.
- **A login:** `POST https://rtc.live.cloudflare.com/v1/turn/keys/{key id}/credentials/generate-ice-servers` with
  `Authorization: Bearer {token}` and `{"ttl": seconds}`; 201 with `iceServers` (STUN, then TURN with `username` and
  `credential`). At most 48 hours. Revoke: `POST …/credentials/{username}/revoke`, 204. An optional
  `customIdentifier` shows in analytics.
- **Addresses:** `turn.cloudflare.com`, UDP 3478 and 443, TCP 3478 and 80, TLS 5349 and 443; the nearest location by
  anycast; IPv4 and IPv6 to the relay, relayed addresses IPv4 only. The docs contradict themselves about port 53 (said
  to time out in browsers); leave it out.
- **Limits per relayed connection:** about 50 to 100 Mbit/s and 5 to 10 thousand packets a second; no limit on length,
  logins renewed at least every 48 hours; issue at most about 500 logins a second and use more than half of those
  issued. Sending to many new addresses quickly looks like port scanning and is dropped.
- **Privacy:** "Cloudflare cannot access the contents of the media being relayed" (WebRTC encrypts it); it processes
  IP addresses, ports and session timing. No retention period is stated.
- **Usage:** GraphQL only (`callsTurnUsageAdaptiveGroups`: bytes out and in, connections, by location, key, tag),
  about 30 seconds behind; the token needs Account Analytics.

## 4. What H does (none of it goes in the repository)

1. Create the Cloudflare TURN key; give the key ID and API token to the server's configuration.
2. Create the Firebase project and the Android app in it; keep `google-services.json` and an FCM service-account key
   for the server's configuration and CI's secrets.
3. Set up the internal testing track in Play Console and add the family's addresses as testers.
4. Keep the upload key safe (outside the repository and its CI logs).
5. Deploy each server change, and test each app build on a Samsung phone with the checklist in section 6.

## 5. Proposed PR order (each discussed and shown before it is built)

1. **Design:** mockups in `design/` for the incoming call, the call screen, the call ended state and the chat rows;
   a rule in `design-notes.md`; the `/privacy` page.
2. **Server, calls** (2a, 2026-11-26): the `calls` table (migration `Calls`, since folded into `Initial`), the call states, the REST steps, socket frames,
   the chat line, the endings in section 2, the rate limit, the protocol version, the switch. Tests. **2b, web** (2026-11-26): the call
   lines drawn in the chat and the list (mockups 29 and 30), and the missed-call notification. Settled while designing 2a
   (H, 2026-11-26): the server decides which answer wins (no "select answer" step as in Matrix); each offer and answer carries
   all its addresses (no trickle ICE: one message, about a second slower to start); offers and answers stay in memory only;
   two people calling each other at once get the first call; a phone in a call says "still here" every 30 s and 90 s of
   silence ends it; a missed call notifies even in a muted chat; a person who cannot take calls (no app) is not offered the
   button, checked once phones register (PR 4).
3. **Server, relay:** Cloudflare logins (3 hours, tag, revoke), a fake Cloudflare in tests. Settled while designing it
   (H, 2026-11-26): a device asks `POST /api/calls/relay` for its login before it builds its offer or answer (they carry
   every address), so the login cannot come in the start or accept answer; the call it starts or answers claims it, a login
   no call claims within the ring time and 15 s is taken back, and all of a call's logins are taken back as it ends (a
   revoked login is dropped by Cloudflare "after a short delay" [stated: Cloudflare FAQ]). One key per environment, made by
   a script in the operations repository [stated: the operations session].
   Split in two (H, 2026-11-26): **4a** the app's registration (`PUT /api/push/fcm`, table `fcm_devices`), the FCM client
   with Google's login written by hand (no Google package), and the call pushes; **4b** messages and the owner's notices by
   FCM too. Settled while building 4a: a call is refused (`cannot_take_calls`) unless the person called has the app on a
   live session; a ringing call that ends without being answered on a device is pushed to its apps as `call-end` with how
   it ended, which is also their missed-call notification (Web Push still tells browsers). Settled while building 4b: a
   message wakes the app with `message`, its conversation and its id (high priority), a recall with `recall` (normal
   priority, only to apps at the "words" level), the owner's notices with `owner` and their kind (normal priority).
4. **Server, phones:** registering FCM tokens, sending with FCM's HTTP v1 API, the call and cancel pushes with their
   expiry, a fake FCM in tests.
5. **Android, the shell:** the project, the web view locked to Gom, the bridge, the session, FCM registration, CI
   build, notification channels. No calls yet. Split in two (H, 2026-11-26): **5a** the server and the page (FCM sent to
   the installation id, `GET /api/push/notice` for the app's words, Settings working through the app, the bridge's protocol 1);
   **5b** the `android/` project and its CI. Package ids `io.github.quaint666.gom` and `io.github.quaint666.gom.staging`;
   settings (base address, Firebase values) from Gradle properties outside the repository.
6. **Android, calls:** `core-telecom`, the WebRTC library, the phoneCall foreground service, the incoming full-screen
   screen, the call screen, ICE restart, renewing logins. Split in five (H, 2026-11-26): **6a** the page's call buttons ask the
   app (its hello says `calls: true`; the bridge's `{t: 'call'}`); **6b** the app's call engine (Telecom, the call service, the
   ringing notification, the call steps, a socket only during a call, the `call` and `call-end` pushes); **6c** the call screens
   (Compose, mockups 21 to 28, screen off at the ear); **6d** the sound (WebRTC, relay logins, restart after a network change,
   renewing logins, routes through Telecom); **6e** readiness (Samsung's sleeping apps, full-screen ringing turned off, a screen
   for no connection). Settled then: WebRTC `io.github.webrtc-sdk:android` (BSD; Google publishes no build, GetStream's last
   release was September 2025), `core-telecom` 1.1.0, OkHttp for the call socket; the call service is `phoneCall` while ringing
   and adds `microphone` once the person answers or calls (Android lets the microphone start only after a tap); the call
   screens are in the phone's language, as the app's notifications; the call protocol and timings are copied in Kotlin and a
   test checks them against the page's; with full-screen ringing turned off a call rings as a banner;
   `Calls:AppsTakeCalls` is turned on only once all five are in (that switch and `Calls:Enabled` were removed on 2026-12-05:
   calls are always on).
7. **Android, release:** the Samsung sleep guide, the update check, the Play listing and declarations.
8. **Web calls** (section 2b; H, 2026-11-26), before 6: **8a** the mockups (screens 31 to 35, the one-row buttons, the call
   bar); **8b** the server: who can take a call; **8c** the page: calling, ringing, answering, the call screen; **8d** the page:
   the call bar, the network-change restart, renewing relay logins. The test APK once planned here, to try calls in the app's web
   view, was dropped: the app's calls are native, as planned in section 1 (H, 2026-11-26).

## 6. Checklist for each app build (on a Samsung phone)

- Incoming call with the app closed, the screen locked, and the phone in "Deep sleeping apps" and out of it.
- Talking with the screen off and the phone at the ear; switching to speaker and to a Bluetooth headset.
- Moving from Wi-Fi to mobile data during a call.
- A call over 3 hours (or a lifetime set short for the test) keeps going after the login is renewed.
- Both phones on mobile data (the relay is used); the call connects and sounds right.
- Calling someone already in a call; declining; missing; hanging up while it rings; another device of the same person.
- A muted chat still rings; the "nothing" notification setting hides the name on the lock screen.

## 7. Not verified yet

- Calls on iOS 26 and Chromium's background-microphone issue may have changed since the sources above.
- How Android 15 and 16 treat the full-screen permission for an app from the Play Store's internal track (a calling
  app should keep it [inferred]).
- Which WebRTC library is current, and `core-telecom`'s exact minimum Android version in its 1.1.0 build files.
- How Samsung's sleeping lists affect FCM high-priority pushes.
- The relay traffic per call: to measure in Cloudflare's analytics once calls run.

## 8. Main sources

- iPhone: [webrtc-reprex](https://github.com/roumail/webrtc-reprex); WebKit Safari 26.x notes
  ([26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/),
  [26.6](https://webkit.org/blog/18178/webkit-features-for-safari-26-6/)).
- Android browser: [Chromium issue 374374232](https://issues.chromium.org/issues/374374232);
  [incoming-call notifications](https://whatpwacando.today/incoming-call-notifications/).
- Android native: [CallsManager](https://developer.android.com/reference/androidx/core/telecom/CallsManager);
  [Jetpack stable releases](https://developer.android.com/jetpack/androidx/versions/stable-channel);
  [foreground service changes](https://developer.android.com/develop/background-work/services/fgs/changes);
  [full-screen intent limits](https://source.android.com/docs/core/permissions/fsi-limits);
  [twilio_voice #297](https://github.com/cybex-dev/twilio_voice/issues/297);
  [GetStream webrtc-android](https://github.com/GetStream/webrtc-android).
- FCM: [message priority](https://firebase.google.com/docs/cloud-messaging/android-message-priority.md.txt).
- Cloudflare: [TURN](https://developers.cloudflare.com/realtime/turn/),
  [FAQ](https://developers.cloudflare.com/realtime/turn/faq/),
  [credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/),
  [pricing](https://developers.cloudflare.com/realtime/pricing/),
  [analytics](https://developers.cloudflare.com/realtime/turn/analytics/).
- Play: [testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en);
  [developer verification](https://android-developers.googleblog.com/2026/06/android-developer-verification.html).
- Ring times: [WhatsApp (third party)](https://www.itgeared.com/how-long-does-whatsapp-ring-for/);
  [Telegram request](https://bugs.telegram.org/c/762/10).
