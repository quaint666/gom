# The Android app

`android/` is the Android app: Gom's pages in a web view, with notifications through Firebase Cloud Messaging and voice calls of its own (`docs/voice-calls.md`); it lets the page use the microphone for voice messages. It needs the Android SDK (`ANDROID_HOME`, or `android/local.properties` with `sdk.dir=…`) and a JDK 17 or newer; the Gradle wrapper fetches the rest.

Notifications stack per conversation (`Notices.kt`, a messaging-style notification) with two actions handled by `NoticeReceiver.kt`: Reply, which sends the typed words (one retry on the same client id, so a repeat cannot duplicate it) and marks the chat read up to the newest message the notification showed, and "Đánh dấu đã đọc", which marks only up to that message, never everything. The app reports a message delivered from its notification alone, does not announce the chat that is on screen, and shows an offline screen that goes away when the network returns. A disappearing message's line leaves the notification when its time runs out (`Expiry.kt`, `docs/architecture.md`). Back goes to the page before inside the web view, and the page's own overlays (a dialog, a menu, the emoji panel) take it first (`Scripts/overlay.ts`). Checked on an emulator on 2026-12-10 against production (`docs/redesign.md` section 10).

When Gom cannot be reached the app shows its own screen over the page (`OfflineScreen.kt`), the web page's (`offline.html`) drawn natively: an icon, a title, one sentence, "Thử lại" / "Try again" and a status line. It has two cases, no network on the phone ("Chưa có mạng") and a network with no answer from the server ("Gom đang nghỉ một chút"), told apart by whether the phone has a network that is meant to reach the internet. It tries again by itself after 1, 5, 15 and then every 60 seconds (`RetryCycle.kt`, `OfflineRules.kt`: the web page's steps), at once when the phone has a network again, never while the app is in the background, and takes itself away when a load ends without having failed (the web view reports an HTTP error BEFORE it reports the page started, seen on an emulator, so a failure is held until the load that ends takes it: clearing it when a load starts hid the screen and stopped the tries). A failure is a main-frame load error (`onReceivedError`) or a main-frame answer of 502, 503, 504 or 530 (`onReceivedHttpError`: what Cloudflare says with its tunnel or the app down); any other status is the page's own to show. Its words follow the phone's language (`values/` is Vietnamese, `values-en/` English), not the page's choice, which the app cannot read before a page has loaded; its colours are the call screens' (`call_` colours, light and dark).

There are two flavours, `prod` (`io.github.quaint666.gom`) and `staging` (`io.github.quaint666.gom.staging`, installed beside it). Each reads its settings from Gradle properties, normally in `~/.gradle/gradle.properties` and never in this repository:

```
gom.prod.baseUrl=https://…                # the server, https only
gom.prod.alsoAllow=…                      # optional: one more host whose pages may load in the app (a sign-in in front of the server); never the bridge or microphone
gom.prod.firebase.projectId=…             # the Firebase Android app's values; without all four, the build has no notifications
gom.prod.firebase.appId=…
gom.prod.firebase.apiKey=…
gom.prod.firebase.senderId=…
```

and the same with `gom.staging.`. Then `cd android && ./gradlew assembleStagingDebug` builds `app/build/outputs/apk/staging/debug/app-staging-debug.apk`. `./gradlew lintProdDebug testProdDebugUnitTest :calls:testDebugUnitTest` is what CI runs (with a placeholder address and no Firebase values).

**The MLS library** (`mls/`, used by the native app's `core/`, not by the released app) is Rust: building it needs rustup (`mls/rust/rust-toolchain.toml` names the version) and the NDK `gradle/libs.versions.toml` names, on Linux. `./gradlew :mls:assembleRelease :mls:pages16kDebugAndroidTest` builds it and tests it on an emulator with 16 KB pages, `mls/check-16k.sh` then checks the alignment, and `cargo test` in `mls/rust/` runs its rules without Android.

**The requests** (`net/`) are what the app and the core both ask Gom with, and `shares/` is what both take another app's "Share" with. **The native app** is being built beside the released one: `core/` holds the sealed sign-in, the carry-over from the web view, the reading of the server's answers and the screens (the chat list, a conversation: reading, writing, replies, reactions and the message menu, and contacts: friends, requests, cards and reports), and `native/` is the app around them, with its own id (`io.github.quaint666.gom.next`), never published. `./gradlew :native:assembleDebug -Pgom.native.baseUrl=https://…` builds it. Its words and colours come from `shared/`, so it needs Node too, and its encrypted chats are `mls/`'s, so it needs rustup and the NDK. `./gradlew :core:lintDebug :core:testDebugUnitTest` checks it on this machine; `./gradlew :core:phoneDebugAndroidTest` runs what needs a phone (Android Keystore, the web view's data, the screen) on an emulator Gradle makes.

**Calls** are `calls/`, shared with the released app: the service, the call screen and the protocol, with their tests. A call rings in the native app only in a build with the four Firebase values.

**Notifications in the native app.** The code that makes them is `notices/`, shared with the released app. A build gets push only
when given the four values as `gom.native.firebase.projectId`, `appId`, `apiKey` and `senderId` (in `~/.gradle/gradle.properties`
or with `-P`, never in the repository), from an Android app registered in the Firebase project under
`io.github.quaint666.gom.next`; the server needs nothing new, as it sends with the project's service account. Without them
Settings says the phone cannot receive notifications. Not yet tried on a phone.

**The native app's Settings** (`core/`, `screens/Settings*.kt`) is a list of parts, each a screen of its own. What is kept on the server is asked for each time Settings comes to the front; light or dark, pure black and the depth of dark are kept on the phone. The chat backgrounds are the pages' own files (`wwwroot/patterns`), turned into Kotlin paths by the build. Of the owner's parts, requests to join and contact messages are screens of the app (`screens/OwnerScreens.kt`, `owner/OwnerApi.kt`), their lists held in memory only; the others say they open in the browser, where the owner signs in again. Signing out, deleting the account and a session the person ended go through one place (`Account.kt`) that removes what the phone holds of them; a later part that keeps more (notifications, shortcuts) removes it there.

**The shared Kotlin** (`shared/`, not used by the released app yet) is written by the build from the web's sources, which needs Node and `npm ci` in `src/Gom.Web/`. `./gradlew :shared:testDebugUnitTest` writes it, compiles it and compares its words with what the TypeScript gives.

An invite link (`https://<the build's server>/join/…`) opens the app, not a browser, once Android has checked that the server vouches for the app: the manifest's filter on the main screen has `autoVerify`, the host of the build's own server (`manifestPlaceholders["gomHost"]`, from `gom.<flavour>.baseUrl`; a build with none set gets `gom.invalid`, which matches nothing) and the path `/join/`. The server answers the check with `/.well-known/assetlinks.json`, built from its settings `AppLinks__AndroidPackage` and `AppLinks__AndroidFingerprints__0…` (docs/configuration.md): the SHA-256 fingerprint of the key that signs the build. For installs from Google Play that is the *app signing key* shown in Play Console (Protected with Play, Play app signing), not the upload key. There is no `gom://` scheme for Android: it can be taken over by another app, and is a dead link where the app is not installed. To try a link without a public server, `adb shell pm set-app-links --package <id> 2 <host>` marks the host verified on a test device.

A release for Google Play is signed with Play's upload key (Google keeps the app's own signing key), from four more Gradle properties on the machine that builds it:

```
gom.upload.storeFile=/…/upload.p12        # the upload keystore
gom.upload.storePassword=…
gom.upload.keyAlias=…
gom.upload.keyPassword=…
```

`./gradlew bundleProdRelease` then builds `app/build/outputs/bundle/prodRelease/app-prod-release.aab`; without all four, a release build stops at once. Its version name is `VERSION`, and its version code the same number written as one (1.2.3 is 10203).

A release is shrunk by R8, and `app/proguard-rules.pro` and `calls/consumer-rules.pro` keep what native code finds by name. CI cannot make a call: after changing
those rules, WebRTC or the build tools, try one on a shrunk build.

`./gradlew publishProdReleaseBundle` uploads it to Play's internal testing, rolled out to every tester at once (Gradle Play Publisher). It signs in to Play as a Google Cloud service account allowed to release to testing tracks of this app only, never production; its key is a JSON file named by one more property on the machine that builds it:

```
gom.play.serviceAccountFile=/…/play-publisher.json
```

Without it every build still works; only the upload fails. `--artifact-dir <dir>` uploads a bundle already built and checked, instead of building again. The release notes testers see are `app/src/main/play/release-notes/en-US/default.txt` (at most 500 characters), changed in the release's pull request. Staging is never uploaded.

Closed testing gets the same release without a second upload (Play refuses a version code twice): after the upload to internal testing, `./gradlew promoteProdReleaseArtifact --from-track internal --promote-track alpha` promotes that release to the closed track `alpha` (Gradle Play Publisher). The build machine's `gom-build <tag> publish` runs both. The task is listed by `gradlew tasks --all` on the build machine **[verified: the homelab session, 2026-12-06]**. **[Not verified: that the service account's testing-track right covers a promote to `alpha`; the first scripted run is the test.]** A refused promote prints Play's error and a warning, and the upload still counts as done (exit 0).

## The release where the native app replaces the web-view app

Nobody signs in again or turns notifications on again only if the native app is, to Android and to the server, the same app. The
steps, at the release:

1. **Id and key.** `native/build.gradle.kts` takes `applicationId` `io.github.quaint666.gom` (the rehearsal properties go), the
   `staging` flavour with its `.staging` suffix, and the released app's upload signing, `checkUploadKey`, R8 and Play publishing.
   Play's app signing key stays, so installs from Play update in place. An APK installed by hand updates only if it is signed with
   the same key as the one on the phone; otherwise Android refuses it, and removing the app signs out.
2. **Version code.** The released app's formula from `VERSION` (in place of 1), so it is higher than what phones hold.
3. **Settings of the build.** The same server address, and the same Firebase values as `gom.prod.firebase.*`: the push address on
   the server belongs to that Firebase app. A Firebase app registered for `.next` is then unused.
4. **Keep the names.** The alias `io.github.quaint666.gom.MainActivity` (launcher icon, old notifications), the class
   `io.github.quaint666.gom.NoticeReceiver`, the channel ids `messages`, `owner`, `missed_calls` and, for calls, `ringing` (a
   person's Android settings hang on the ids), the preference file `gom.push` (push address, whether Android was asked) and, with
   calls, the released app's `Readiness` preferences, so its questions are not put again.
5. **Permissions.** The native manifest declares every permission of the released app's that is still used (microphone, camera,
   calls), or Android drops what the person granted.
6. **Links and sharing.** The server's `AppLinks__AndroidPackage` and fingerprints stay as they are. The "Share" filter comes with
   sharing into the app.
7. **Calls.** A phone that takes calls registers `video` and `screen` on `PUT /api/push/fcm`, as the web-view app did.
8. **The released app's module** (`app/`) goes, and `removeSuffix(".next")` in the native `MainActivity`.

What the update does not keep (decided): drafts, unsent messages, light or dark and recent stickers, and keys made inside the web
view, so such a phone asks for the recovery key. The release notes say so. The server goes on serving web-view apps it has not
refused (OPS-11).

### Trying the upgrade before the release

No CI run installs one app over the other. On an emulator with Google Play (for push) or a phone, against a test server with push
set up, build both on the same machine, so that the debug key is the same:

```
./gradlew :app:assembleStagingDebug
./gradlew :native:assembleDebug -Pgom.native.baseUrl=<the staging address> \
  -Pgom.native.rehearsal.applicationId=io.github.quaint666.gom.staging -Pgom.native.rehearsal.versionCode=999999 \
  -Pgom.native.firebase.projectId=… -Pgom.native.firebase.appId=… -Pgom.native.firebase.apiKey=… -Pgom.native.firebase.senderId=…
```

with the Firebase values the staging build uses. Install the first with `adb install`, do what the left column says, then install
the second over it with `adb install -r` (never uninstall):

| Before | After the update |
|---|---|
| Signed in, two-step on | Still signed in, no code asked, no new-sign-in notice (ACC-35) |
| Notifications on, the messages channel silenced | A message sent before the app is opened is notified; Settings shows the same level; the channel is still silent (PLT-54) |
| Level set to "name only" | A new notification offers no Reply (NOT-25) |
| A notification left showing | Its tap opens the chat; "Đánh dấu đã đọc" and Reply work (PLT-55) |
| The icon moved to the home screen | It is still there and opens the app |
| An invite link to hand (with a server that vouches for the build, or `adb shell pm set-app-links`) | It opens the join screen (PLT-55) |
| The network off during the update, then on | Nothing lost; signed in once the server answers (ACC-35) |
| The session ended from another device | Sign-in, and nothing of the person's (ACC-31) |

Also once: restart the phone after the update and send a message (NOT-22), and against a server that refuses the build's release,
that the update screen comes with the sign-in kept (PLT-38). Real push after a restart, and what a maker's Android does to a
stopped app, show only on a real phone.
