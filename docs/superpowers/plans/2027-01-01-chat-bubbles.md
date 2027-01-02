# Chat bubbles (Android) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can turn a chat's notification into a bubble and read and answer that chat in it.

**Architecture:** The bubble is a second window showing the existing `ConversationScreen`. Both windows share one live session (socket, outbox, drafts), and "which chat is on screen" follows the window on top. The notification of a chat carries bubble details and a long-lived shortcut; Gom hushes it instead of cancelling it while it is a bubble.

**Tech Stack:** Kotlin, Jetpack Compose, platform bubble APIs (minSdk 31), AndroidX core notifications.

**Spec:** the four requirement lines and "What was measured" below.

## Requirement lines (approved 2027-01-01)

Added to `docs/requirements.md` in PR 2, together with their tests.

- NOT-27  [on: android] With notifications at "words", a person MUST be able to turn a chat into a bubble with the button Android puts on its notification, and later messages in that chat MUST bubble. The bubble MUST show that chat's messages and message field; calls, chat information and everything else MUST open the full app. (H 2027-01-01)
- NOT-28  [on: android] A hidden chat, or one whose words are hidden, MUST NOT bubble, and hiding it MUST remove its bubble. (H 2027-01-01)
- NOT-29  [on: android] Reading a bubbled chat, here or elsewhere, MUST silently keep its notification instead of closing it, until the person dismisses the bubble. This is an exception to NOT-9, NOT-17 and NOT-19. (H 2027-01-01)
- NOT-30  [on: android] While the phone has bubbles turned off, notification settings MUST say so, with a button to Android's settings. (H 2027-01-01)

Also decided: when a disappearing chat's last line runs out, the notification and its bubble both go.

## What was measured (Android 16, One UI 8.5, a throwaway app)

- The bubble button does nothing on a notification with no tap action.
- An app starts at bubble preference "none"; the button makes it "selected", chat by chat.
- A post without bubble details drops the bubble, and so does a cancel. A silent re-post keeps it.
- The choice survives a cancel and a dismissal: the next post bubbles again.
- The window behind an open bubble is **not paused**; it only stops being top-resumed. On closing, the window behind becomes top-resumed *before* the bubble's window is paused.
- A closed bubble's window is stopped, not destroyed.

## Global Constraints

- minSdk 31; no new library.
- Warnings are errors (Kotlin and lint).
- UI text is Vietnamese and English, from `src/Gom.Web/Scripts/strings/app.ts`.
- One source per value; a new feature gets its own file.
- Tests check requirement lines and carry `// Requirement: ID`; see each new test fail first.
- No Gradle on the laptop: tests run on the build machine. Unit: `./gradlew :core:testDebugUnitTest testProdDebugUnitTest`. Screens: `./gradlew :core:phoneDebugAndroidTest`. Lint and builds also run in CI.
- The repo is public: no hostnames, addresses or real people's data.
- One branch and PR per part, each under about 1,500 changed lines.

## Review Focus

1. The app is signed out while a bubble exists: the bubble shows nothing of anyone's and closes (ACC-36, ACC-41).
2. A reply typed in the bubble with no connection: kept and sent once, never twice (MSG-7, MSG-9).
3. A message arrives in a bubbled chat that was read: the notification shows the new line only, not the read ones again.
4. The bubble's chat is left, removed or hidden on another device: the bubble does not go on showing it.
5. The app's process was ended and a tap on the bubble starts it: the chat opens from the phone's copy, with no blank screen.

---

## PR 1: two windows can be correct (branch `bubbles-1-windows`)

No visible change. Requirements already exist: NOT-9, MSG-20, DLV-10.

### Task 1: The chat on screen follows the window on top

**Files:**
- Create: `android/core/src/main/kotlin/io/github/quaint666/gom/core/notify/Watching.kt`
- Create: `android/core/src/main/kotlin/io/github/quaint666/gom/core/screens/OnTop.kt`
- Modify: `core/Gom.kt`, `screens/ChatsHome.kt` (the `LifecycleResumeEffect(open)`), `screens/ConversationScreen.kt` (the `front` effect in `Messages`), `app/.../nativeapp/MainActivity.kt`
- Test: `core/src/test/.../core/notify/WatchingTest.kt`, `core/src/androidTest/.../core/screens/ThreadExtrasTest.kt`

**Interfaces (produces):**
- `class Watching(say: (String?) -> Unit)` with `fun look(window: Any, chat: String?)` and `fun away(window: Any)`. It says the chat of the last `look` still held; a window leaving takes back only its own.
- `Gom.watching: Watching`, saying into `notices.viewing`.
- `val LocalOnTop: ProvidableCompositionLocal<Boolean>`, default `true`.
- `@Composable fun Watches(gom: Gom, chat: String?)`: looks while resumed and on top, away otherwise. It replaces the direct `notices.viewing` calls.

- [ ] **Step 1: Write the failing unit test**

```kotlin
// Requirement: NOT-9
@Test fun a_window_that_leaves_late_does_not_take_back_what_another_says_now() {
    val said = mutableListOf<String?>()
    val watching = Watching { said += it }
    val main = Any(); val bubble = Any()
    watching.look(main, "c")
    watching.look(bubble, "d")
    watching.look(main, "c")
    watching.away(bubble)
    assertEquals("c", said.last())
    watching.away(main)
    assertNull(said.last())
}
```

- [ ] **Step 2: Write the failing screen tests** in `ThreadExtrasTest`, drawing `GomScreens` inside `CompositionLocalProvider(LocalOnTop provides onTop)`:
  - `a_chat_behind_another_window_is_not_the_one_looked_at`: open chat `c`; set `onTop = false`; `notices.looking` is null; set it true; it is `"c"`.
  - `a_message_arriving_behind_another_window_is_not_read`: with `onTop = false`, send a new message on the socket; no `POST /api/conversations/c/read` with its `seq`; set true; the POST arrives.
- [ ] **Step 3: Run them; all three fail.**
- [ ] **Step 4: Implement.** `Watching` keeps an ordered map of window to chat under a lock; `look(window, null)` is `away`. In `MainActivity`, hold `onTop` as state, set it in `onTopResumedActivityChanged`, and provide `LocalOnTop` around `GomScreens`. The `front` flag in `Messages` also requires `LocalOnTop.current`.
- [ ] **Step 5: Run unit and screen tests; all pass.**
- [ ] **Step 6: Commit** `Android: the chat on screen follows the window on top`

### Task 2: One live session, however many windows

**Files:**
- Create: `core/live/Holds.kt`, `core/screens/PersonChats.kt`
- Modify: `core/Gom.kt`, `screens/ChatsHome.kt` (`class Chats` moves out as `PersonChats`)
- Test: `core/src/test/.../core/live/HoldsTest.kt`

**Interfaces (produces):**
- `class Holds(start: () -> Unit, stop: () -> Unit) { fun enter(); fun leave() }`: `start` on the first holder, `stop` when the last leaves.
- `class PersonChats(gom: Gom, me: Me)`: everything `Chats` had, and
  - `val writings: MutableMap<String, Writing>` (drafts, one for both windows);
  - `fun enter()` / `fun leave()`: the start and stop of today's `LifecycleStartEffect`, through `Holds`;
  - `fun show(window: Any, chat: String): OpenThread` / `fun hide(window: Any)`: socket frames, reads, pins and the unsent list go to every open one.
- `Gom.take(me: Me): PersonChats` / `Gom.give(chats: PersonChats)`: one per signed-in person, closed when nobody holds it.

- [ ] **Step 1: Write the failing test**

```kotlin
// no requirement: one connection for two windows is how it is built
@Test fun it_starts_with_the_first_holder_and_stops_with_the_last() {
    var starts = 0; var stops = 0
    val holds = Holds({ starts++ }, { stops++ })
    holds.enter(); holds.enter()
    assertEquals(1, starts)
    holds.leave()
    assertEquals(0, stops)
    holds.leave()
    assertEquals(1, stops)
}
```

- [ ] **Step 2: Run it; it fails.**
- [ ] **Step 3: Implement `Holds`, then move `Chats` to `PersonChats.kt`.** `ChatsHome` takes and gives it in a `DisposableEffect`, and keeps its `rememberSaveable` drafts by restoring them into `writings` (MSG-67). The network watch stays in the screen. Signing out closes it whatever is held.
- [ ] **Step 4: Run all unit and screen tests; all pass**, `SendingTest`, `OfflineTest` and `LiveChatListTest` above all.
- [ ] **Step 5: Commit** `Android: one live session shared by the windows`, then push and open PR 1.

---

## PR 2: bubbles (branch `bubbles-2`, on PR 1)

### Task 3: The notification carries a bubble, and is hushed instead of cancelled

**Files:**
- Create: `android/notices/src/main/kotlin/io/github/quaint666/gom/Bubbles.kt`
- Modify: `notices/.../Notices.kt`
- Test: `android/app/src/test/kotlin/io/github/quaint666/gom/BubblesTest.kt`

**Interfaces (produces):**
- `data class Bubble(val shortcut: String, val open: PendingIntent, val icon: IconCompat)`
- `NoticeHost.bubble(context: Context, conversation: String, notice: Notice): Bubble?`, default null. `open` is mutable.
- `enum class Close { CANCEL, HUSH }` and `fun closing(bubbled: Boolean): Close`
- `fun linesKept(read: Boolean, lines: Int): Int`: 0 when `read`, else `lines`.
- `Notices.shut(context: Context, chats: Set<String>)`: cancels theirs, bubbled or not.

- [ ] **Step 1: Write failing tests**
  - `// Requirement: NOT-29`: `closing(bubbled = true) == Close.HUSH`, `closing(false) == Close.CANCEL`.
  - `// Requirement: NOT-29`: `linesKept(read = true, lines = 5) == 0`, `linesKept(false, 5) == 5`.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
  - `post()`: for a stacked message notification, ask `host.bubble`; when not null set `setShortcutId`, `setLocusId` and `BubbleMetadata(open, icon)`. A notification marked `gom.read` contributes no earlier lines.
  - `clear()`: when the shown one has `FLAG_BUBBLE`, re-post it with the bubble's `suppressNotification`, `setOnlyAlertOnce`, silent, and the extra `gom.read`. This covers `read()`, `catchUp()` and `viewing`.
  - `expire()` with no line left cancels outright (not through `clear`).
  - `recall`, `addOwnLine`, `restore`, `expire` rebuild from the shown notification. AndroidX carries the bubble details over; check that on the device (Task 7).
- [ ] **Step 4: Run; they pass. Commit.**

### Task 4: Which chats bubble, and their shortcuts

**Files:**
- Modify: `core/share/Shortcuts.kt`, `core/notify/PhoneNotices.kt`, `app/.../NativeNotices.kt`, `screens/SharePicker.kt` (`ChatShortcuts`)
- Test: `core/src/test/.../core/share/ShortcutsTest.kt`

**Interfaces:**
- Consumes: `Bubble`, `NoticeHost.bubble`, `Notices.shut` (Task 3).
- Produces: `fun bubbles(chat: Conversation?): Boolean`; `ShortcutPlace.ensure(chat: ChatShortcut)`; `PhoneNotices.shut(chats: Set<String>)`.

- [ ] **Step 1: Write the failing test** (`// Requirement: NOT-28`): `bubbles` is false for null, for `hidden`, and for `wordsHidden`; true otherwise.
- [ ] **Step 2: Run; it fails.**
- [ ] **Step 3: Implement.**
  - `ensure`: `pushDynamicShortcut`, long-lived, with a `Person` and a `LocusId`, the same intent as `show` builds, and no share category.
  - `NativeNotices.bubble`: `gom.keptRow(conversation)`; null unless `bubbles(row)`; `ensure` its shortcut; a mutable `PendingIntent` to `BubbleActivity` with data `<origin>/c/<id>`.
  - `ChatShortcuts` also calls `gom.notices.shut` with the chats where `bubbles` is false.
  - `shut` and `wipe` delete the per-chat notification channels Android makes (`conversationId` among them; all of them on wipe), so no chat name stays (ACC-41).
- [ ] **Step 4: Run; it passes. Commit.**

### Task 5: The bubble's window

**Files:**
- Create: `core/screens/BubbleScreen.kt`, `app/.../nativeapp/BubbleActivity.kt`
- Modify: `app/src/main/AndroidManifest.xml`, `screens/ConversationScreen.kt`
- Test: `core/src/androidTest/.../core/screens/BubbleScreenTest.kt`

**Interfaces:**
- Consumes: `Gom.take/give`, `PersonChats.show/hide/enter/leave`, `Watches`, `LocalOnTop`.
- Produces: `@Composable fun BubbleScreen(gom: Gom, chat: String, full: (String) -> Unit, gone: () -> Unit)`, where `full` takes a path on Gom.
- `ConversationScreen` gains `full: (() -> Unit)? = null`: when set, the call buttons, call-back, joining a room, threads, information, group and person cards, reporting and "my stickers" all call it and nothing else.

- [ ] **Step 1: Write failing screen tests** (`// Requirement: NOT-27`)
  - `the_bubble_shows_its_chat_and_the_message_field`: the chat's message and the field are there; the chat list is not.
  - `a_message_sent_from_the_bubble_goes_to_that_chat`: one `POST /api/conversations/c/messages`.
  - `everything_else_opens_the_full_app`: pressing information, then call, gives `full` `"/c/c"` each time, and no call starts.
  - Signed out: `gone` is called and no message text is on screen (`// Requirement: ACC-36`).
  - The chat is no longer in the list: `gone` is called.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
  - `BubbleScreen`: `GomLook`, the signed-in person from `account.keptMe()`, `KeyGate`, then `ConversationScreen`; Back calls nothing of its own, so Android closes the bubble.
  - `BubbleActivity`: reads the id with `tappedPath`, provides `LocalOnTop`, `full` starts `MainActivity` as `NativeNotices.open` does.
  - Manifest: `android:allowEmbedded="true"`, `android:resizeableActivity="true"`, `android:exported="false"`, `android:windowSoftInputMode="adjustResize"`.
- [ ] **Step 4: Run; they pass. Commit.**

### Task 6: Settings says when bubbles are off

**Files:**
- Modify: `core/notify/PhoneNotices.kt`, `core/notify/PushSetting.kt` (the `Switch` card), `screens/NotificationsSettings.kt`, `app/.../NativeNotices.kt`, `src/Gom.Web/Scripts/strings/app.ts`
- Test: `core/src/androidTest/.../core/screens/ThreadExtrasTest.kt`

**Interfaces:**
- Produces: `PhoneNotices.bubblesOff(): Boolean` (`!NotificationManager.areBubblesEnabled()`), `PhoneNotices.openBubbleSettings()` (`Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS`), string `app.phoneBubblesOff`:
  - vi: `Bong bóng trò chuyện đang tắt trong cài đặt của điện thoại.`
  - en: `Chat bubbles are turned off in the phone’s settings.`

- [ ] **Step 1: Write the failing test** (`// Requirement: NOT-30`): with notifications on and `bubblesOff()` true, the words and the button are shown and the button calls `openBubbleSettings`; with false, neither.
- [ ] **Step 2: Run; it fails.**
- [ ] **Step 3: Implement** it beside the `channelOff` hint, with the button `words.app.phoneSettings`, only while the switch is on.
- [ ] **Step 4: Run; it passes. Commit.**

### Task 7: Docs, then the device

**Files:**
- Modify: `docs/requirements.md` (NOT-27 to NOT-30), `docs/decisions.md`, `docs/architecture.md`, `docs/android.md`

- [ ] **Step 1:** Add the four lines; one decisions line: `2027-01-01 (H): Android chat bubbles, per chat by Android's own button; none for hidden chats or below the "words" level (NOT-27 to NOT-30).` In `architecture.md`, say the two windows share one live session and why.
- [ ] **Step 2:** `node tools/check-requirements.mjs` passes.
- [ ] **Step 3: On a phone, with the staging build** (each must be seen, not assumed):
  - the button bubbles a chat, and the next message bubbles;
  - reading it in the app and on the web keeps the bubble;
  - a reply, a recalled message and an expiring message keep or remove it as written;
  - hiding the chat and signing out remove it, and no chat name is left in Android's notification settings;
  - an encrypted chat's words show in the bubble;
  - with the app open behind a bubble, nothing there is marked read;
  - the NOT-30 button lands where the switch can be turned on.
- [ ] **Step 4:** Commit, push, open PR 2.
