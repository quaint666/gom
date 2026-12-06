# The Android app

`android/` is the Android app: Gom's pages in a web view, with notifications through Firebase Cloud Messaging and voice calls of its own (`docs/voice-calls.md`); it lets the page use the microphone for voice messages. It needs the Android SDK (`ANDROID_HOME`, or `android/local.properties` with `sdk.dir=…`) and a JDK 17 or newer; the Gradle wrapper fetches the rest.

There are two flavours, `prod` (`io.github.quaint666.gom`) and `staging` (`io.github.quaint666.gom.staging`, installed beside it). Each reads its settings from Gradle properties, normally in `~/.gradle/gradle.properties` and never in this repository:

```
gom.prod.baseUrl=https://…                # the server, https only
gom.prod.alsoAllow=…                      # optional: one more host whose pages may load in the app (a sign-in in front of the server)
gom.prod.firebase.projectId=…             # the Firebase Android app's values; without all four, the build has no notifications
gom.prod.firebase.appId=…
gom.prod.firebase.apiKey=…
gom.prod.firebase.senderId=…
```

and the same with `gom.staging.`. Then `cd android && ./gradlew assembleStagingDebug` builds `app/build/outputs/apk/staging/debug/app-staging-debug.apk`. `./gradlew lintProdDebug testProdDebugUnitTest` is what CI runs (with a placeholder address and no Firebase values).

A release for Google Play is signed with Play's upload key (Google keeps the app's own signing key), from four more Gradle properties on the machine that builds it:

```
gom.upload.storeFile=/…/upload.p12        # the upload keystore
gom.upload.storePassword=…
gom.upload.keyAlias=…
gom.upload.keyPassword=…
```

`./gradlew bundleProdRelease` then builds `app/build/outputs/bundle/prodRelease/app-prod-release.aab`; without all four, a release build stops at once. Its version name is `VERSION`, and its version code the same number written as one (1.2.3 is 10203).

`./gradlew publishProdReleaseBundle` uploads it to Play's internal testing, rolled out to every tester at once (Gradle Play Publisher). It signs in to Play as a Google Cloud service account allowed to release to testing tracks of this app only, never production; its key is a JSON file named by one more property on the machine that builds it:

```
gom.play.serviceAccountFile=/…/play-publisher.json
```

Without it every build still works; only the upload fails. `--artifact-dir <dir>` uploads a bundle already built and checked, instead of building again. The release notes testers see are `app/src/main/play/release-notes/en-US/default.txt` (at most 500 characters), changed in the release's pull request. Staging is never uploaded.

Closed testing gets the same release without a second upload (Play refuses a version code twice): after the upload to internal testing, `./gradlew promoteProdReleaseArtifact --from-track internal --promote-track alpha` promotes that release to the closed track `alpha` (Gradle Play Publisher). The build machine's `gom-build <tag> publish` runs both. The task is listed by `gradlew tasks --all` on the build machine **[verified: the homelab session, 2026-12-06]**. **[Not verified: that the service account's testing-track right covers a promote to `alpha`; the first scripted run is the test.]** A refused promote prints Play's error and a warning, and the upload still counts as done (exit 0).
