# Android app reference

A native Kotlin app with Jetpack Compose (without Material), a client of the same API and socket as the pages. Building and
publishing are in `docs/android.md`; how the parts work together is in `docs/architecture.md`, section 4.

## Modules

```mermaid
flowchart TB
    app["app<br/>process, activity, push,<br/>runs calls and rooms"]
    core["core<br/>screens, state, requests' answers,<br/>encryption, local copies"]
    calls["calls<br/>WebRTC, call and room services"]
    notices["notices<br/>notifications and FCM registration"]
    net["net<br/>HTTP client, cookies, retries"]
    mls["mls<br/>OpenMLS in Rust through UniFFI"]
    shared["shared<br/>Kotlin generated from the web sources"]
    shares["shares<br/>what another app shares to Gom"]
    app --> core
    app --> calls
    app --> notices
    app --> shared
    core --> net
    core --> shares
    core --> shared
    core --> mls
    calls --> net
    calls --> notices
    calls --> shared
    notices --> net
```

`baselineprofile` ships nothing: it records and times the app's start (`docs/android.md`).

Two flavours, `prod` and `staging`, install side by side. The server's address and Firebase values are build properties and
never in the repository. Minimum Android 12 (API 31). Release builds are shrunk with R8.

## Inside `core`

| Package | Holds |
|---|---|
| `screens` | every screen, in Gom's own look; `GomScreens` is the root |
| `chats` | the list (kept rows first, then the server's), search, catching up, threads and rooms requests |
| `thread` | one conversation: rows, outbox, receipts, mentions, changes, forwarding, media |
| `live` | the socket while the app is in front |
| `e2e` | keys, MLS sync for chats and groups, envelopes, sealed files, trust, linking |
| `send`, `video`, `sound`, `stickers` | the upload tray and job, video conversion, voice messages and playback, stickers |
| `contacts`, `groups`, `owner`, `settings` | requests and state for those screens |
| `notify`, `share`, `calls` | the edges to notifications, sharing and calls, so `core` needs no Firebase or WebRTC |
| root | account, sign-out, cookies' use, local copies (SQLite), update gate, carry-over from the old web-view app |

State is held in plain classes that the screens observe; there is no dependency-injection framework. Requests block and run
off the main thread.

## What stays on the phone

Cookies and keys are sealed with keys in Android Keystore, in folders that are never backed up. Messages are kept as the
server holds them (an encrypted one stays encrypted), with the number of the last event per chat; opened words are kept
sealed. Sign-out, a session ended by the person, or another person signing in removes it all.

## Keeping in step

`Live` holds the socket only while the app is in front, replaces it after silence or a network change, retries with a
growing wait and stops on 4401 and 4426. After each connect it re-reads the list and asks, chat by chat, for what the local
copies missed. Closed, the app is woken by FCM: the push carries ids, `notices` fetches the words with the app's session and
words the notification at the device's level. A call starts a foreground service registered with Android's Telecom.

## Sharing code with the web

Colours, backgrounds, emoji, stickers and every word are generated from the pages' sources at build time
(`src/Gom.Web/kotlin/`), so the two cannot drift. The encryption formats are written twice, once in TypeScript and once in
Kotlin, and held together by shared test vectors in `tests/vectors/`.

## Versions

The app sends its release with every request. A server whose minimum is above it answers `app_update_required` and the app
shows only the update screen. It reads answers forgivingly: unknown fields and frames are ignored (`tests/contract/`).

## Tests

Unit tests for the logic (`testDebugUnitTest`), instrumented tests for screens and Keystore on an emulator, Rust tests for
the MLS rules, and lint. CI cannot make a real call: a change to R8 rules or WebRTC needs a call tried on a shrunk build.
