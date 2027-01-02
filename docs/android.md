# The Android app

`android/` is the Android app, written in Kotlin with Compose (without Material), with notifications through Firebase Cloud Messaging, calls and audio rooms of its own (`docs/voice-calls.md`), and encrypted chats. Until 3.7.0 it showed Gom's pages in a web view. It needs the Android SDK (`ANDROID_HOME`, or `android/local.properties` with `sdk.dir=…`), a JDK 17 or newer, Node with `npm ci` done in `src/Gom.Web/` (its words and colours are written from the pages' sources), and rustup with the NDK `gradle/libs.versions.toml` names (its encryption library is Rust). The Gradle wrapper fetches the rest.

The modules: `app/` is the app around the screens (the process, the activity, push, what runs calls and rooms); `core/` the screens, the requests' answers, encryption and what the phone keeps; `net/` how it asks Gom; `notices/` the notifications; `calls/` calls and rooms; `shares/` what takes another app's "Share"; `shared/` the Kotlin written from the web's sources; `mls/` the MLS library.

Notifications stack per conversation (`Notices.kt`, a messaging-style notification) with two actions handled by `NoticeReceiver.kt`: Reply, which sends the typed words (one retry on the same client id, so a repeat cannot duplicate it) and marks the chat read up to the newest message the notification showed, and "Đánh dấu đã đọc", which marks only up to that message, never everything. The app reports a message delivered from its notification alone and does not announce the chat that is on screen. A disappearing message's line leaves the notification when its time runs out (`Expiry.kt`, `docs/architecture.md`). A person can keep a chat as a bubble with Android's button on its notification (`Bubbles.kt`, `BubbleActivity.kt`); the phone's own bubble switch must be on, which some phones ship off.

When Gom cannot be reached and nothing is kept to show, the app shows its own screen (`CannotReachScreen.kt`): no network on the phone, or a network with no answer from the server. It tries again by itself after 1, 5, 15 and then every 60 seconds, at once when the phone has a network again, and never while the app is in the background.

There are two flavours, `prod` (`io.github.quaint666.gom`) and `staging` (`io.github.quaint666.gom.staging`, installed beside it). Each reads its settings from Gradle properties, normally in `~/.gradle/gradle.properties` and never in this repository:

```
gom.prod.baseUrl=https://…                # the server, https only
gom.prod.firebase.projectId=…             # the Firebase Android app's values; without all four, the build has no notifications
gom.prod.firebase.appId=…
gom.prod.firebase.apiKey=…
gom.prod.firebase.senderId=…
```

and the same with `gom.staging.`. Then `cd android && ./gradlew assembleStagingDebug` builds `app/build/outputs/apk/staging/debug/app-staging-debug.apk`. `./gradlew lintProdDebug testProdDebugUnitTest :calls:testDebugUnitTest` is what CI runs (with a placeholder address and no Firebase values).

`./gradlew lintProdDebug testProdDebugUnitTest :calls:testDebugUnitTest` checks the app on this machine, `:core:lintDebug :core:testDebugUnitTest` the screens' logic, and `./gradlew :core:phoneDebugAndroidTest` runs what needs a phone (Android Keystore, the screens) on an emulator Gradle makes; `:notices:phoneDebugAndroidTest` does the same for what Android holds of a bubbled chat's notification. `sh app/check-apk.sh` after `assembleStagingDebug` checks what only the APK shows.

**The MLS library** (`mls/`) is Rust. `./gradlew :mls:assembleRelease :mls:pages16kDebugAndroidTest` builds it and tests it on an emulator with 16 KB pages, `mls/check-16k.sh` then checks the alignment, and `cargo test` in `mls/rust/` runs its rules without Android.

**Settings** (`core/`, `screens/Settings*.kt`) is a list of parts, each a screen of its own. What is kept on the server is asked for each time Settings comes to the front; light or dark, pure black and the depth of dark are kept on the phone. The chat backgrounds are the pages' own files (`wwwroot/patterns`), turned into Kotlin paths by the build. Each of the owner's parts is a screen of the app (`screens/Owner*.kt`, `owner/`), its lists held in memory only. Signing out, deleting the account and a session the person ended go through one place (`Account.kt`) that removes what the phone holds of them; a later part that keeps more (notifications, shortcuts) removes it there.

**The shared Kotlin** (`shared/`) is written by the build from the web's sources. `./gradlew :shared:testDebugUnitTest` writes it, compiles it and compares its words with what the TypeScript gives.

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

## Baseline Profile

A list of the classes and methods the app uses when it starts and a chat is read. It is packed into each release, and Android
compiles those ahead of time, so the first starts and scrolls after an install or update are not slowed by compiling them. On a
Galaxy A34 (median of 24 cold starts) it took a start from 230 ms to 210 ms, and the slowest 1% of a chat's frames from 27 ms to
19 ms (2026-12-31). An emulator shows no difference.

It is kept in `app/src/main/generated/baselineProfiles/` and no build writes it by itself. Write it again when the screens a person
meets first have changed much. `:baselineprofile` drives an app on an emulator through `Journey.kt` against a server **with made-up
people only**, one of whom has a chat:

```
./gradlew :app:generateBaselineProfile -x :baselineprofile:collectProdNonMinifiedReleaseBaselineProfile \
  -Pgom.staging.baseUrl=https://<test server> \
  -Pandroid.testInstrumentationRunnerArguments.gomId=<id> \
  -Pandroid.testInstrumentationRunnerArguments.password=<password> \
  -Pandroid.testInstrumentationRunnerArguments.chat=<the chat's name in the list> \
  -Pandroid.testInstrumentationRunnerArguments.line=<a message in it>
```

The excluded task is the same journey for the `prod` build; the profile is one for both. A test server with a certificate of its
own needs that certificate trusted by the build being recorded, in an overlay for the `stagingNonMinifiedRelease` source set that is
never committed. `StartupBenchmark` times a cold start without and with the profile; only a real phone's numbers count.

## The update from the web-view app

4.0.0 takes the web-view app's place under the same id and signing key, so installs from Play update in place. The person stays
signed in (ACC-35), and notifications, the home-screen icon and a notification posted before the update keep working: the names
they hang on are kept (the alias `io.github.quaint666.gom.MainActivity`, the class `io.github.quaint666.gom.NoticeReceiver`, the
notification channels, the preference files). Drafts, unsent messages, light or dark, recent stickers and keys made inside the web
view are not carried over, so a phone that had keys asks for the recovery key. The server goes on serving web-view apps it has not
refused (OPS-11).
