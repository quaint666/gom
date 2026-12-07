# The 3.0.0 redesign: Material 3 with Gom's own flavour

Planning record, 2026-12-07. Nothing here is built. **Decided** means H agreed; **proposed** means it is my suggestion and H has not
confirmed it. Claims are marked **[verified]** (seen in code or real output), **[stated]** or **[inferred]**, as in `next-session.md`.

## 1. Why
**[verified: counted in the built stylesheet and `icons.ts`]** The look has drifted: 12 different corner radii (50%, 12, 10, 14, 8,
999, 6, 18, 22, 20, 16 and 9 px); 45 uses of `font-weight: 600`, 8 of 700, 6 of 400 and one of 500, with no 500 file (it falls back to
400); 59 hand-drawn 1.8 px stroke icons; outlines on bubbles, the search box, avatars and the composer; one motion pair
(`--dur: 150ms`, `--ease: cubic-bezier(.2, .7, .2, 1)`). H: the inconsistency is in the chat and the whole app (design, theme, settings,
icons, feel), not only Settings.

## 2. Direction (decided)
- Material 3 as a specification, written by hand in our own CSS, with Gom's flavour kept (section 3).
- No Material library. Google's `@material/web` is in maintenance mode and I found no official Material 3 Expressive support for the web
  **[verified: its discussion #5642 and press, searched 2026-12-07]**; the repo stays framework-free (decision 2026-11-24).
- Material's colour generator is not used: the 42 tested palettes stay (a server test checks 4.5 to 1). Their tokens are mapped to
  Material's role names (primary = `--btn`, secondary container = `--tint`, surface, and so on).
- The native call screens stay "Compose without Material" (decision 2026-11-26).
- Where Material defines nothing (a chat thread), Gom's Messenger-like rules stay (`design-notes.md` rules 17 and 22).

## 3. Kept as Gom's own (decided)
The 42 palettes and the gradients (`--mine`); the 34 chat backgrounds; the round reaction badge, swipe-to-reply, double-tap heart;
"Đã xem bởi n"; the "3 tin nhắn mới" divider; the speech-bubble mark and sage as the default; initials avatars and the square OPS
avatar; Vietnamese-first copy; per-device versus account settings (section 10).

## 4. Tokens (decided unless marked)
- Shape: 4, 8, 12, 16, 20, 28 and full. Bubbles 20, with 6 on the grouped side. Sheets and dialogs 28. List groups 20 outside, 4 inside,
  2 px gaps. Replaces the 12 radii.
- Surfaces: tonal, no borders. The chat list is one rounded container; bubbles are solid.
- State layers: hover 8%, pressed 12%, in place of per-component colours. Touch targets 48 px.
- Focus: one global `:focus-visible` ring (`3px solid var(--ring)`, offset 2) so nothing falls back to the browser default.
- Tap highlight: `:root { -webkit-tap-highlight-color: transparent }`. Inheritance **[verified in Chrome: reaches `a`, `span`, `button`]**.
- Colour tokens keep their names and values. **[verified]** `CallColorsTest` reads `Styles/*.css` from the first `:root` and compares
  Android's `call_` colours to them: keep those tokens, or change `colors.xml` and the test together.
- All 131 `font-size` declarations (all px today **[verified]**) become rem tokens.

## 5. Type (decided)
- Google Sans Flex, variable, weight axis only (400 to 700), self-hosted. Licence: the file in `google/fonts` is the SIL OFL 1.1
  **[verified]**. Served by Google it is 86 KB for latin, latin-ext and vietnamese; ours would be a subset of the OFL file.
- Weights: titles and labels 500, body 400, emphasis and unread 700. No 600: each of the 45 uses becomes 500 or 700.
- Sizes: message text 16/24 (was 15/22), names 16, snippets 14, times 12.
- Why bigger: **[verified: measured in Chrome at 100 px]** its x-height is 52 against Be Vietnam Pro's 53, but at regular weight a Vietnamese
  sentence is 9% narrower (3183 against 3491), so it looks smaller.
- Vietnamese: every candidate has a Vietnamese subset on Google Fonts **[verified]**; the specimen showed tone-mark stacks correctly.
- To do: install `fonttools` (not installed here; `brotli` is) and subset to woff2; ship its `OFL.txt` (replace the current one); remove the three
  `BeVietnamPro-*.woff2` files and the copies in `design/source/fonts`. Fonts are not fingerprinted and the service worker is
  network-first, so the new file gets a new name **[inferred]**.

## 6. Text size (decided)
- Web, desktop and PWA only, per device (localStorage, like Theme): follow system or browser (default), 90, 100, 115, 130%.
  It is a root `font-size` scale on the rem tokens, so it also honours the browser's default size.
- Hidden in the Android app, which already follows Android's font size: **[verified in Chromium's `AwSettings.java`]** the web view
  sets its text size from the system font scale unless the embedder calls `setTextZoom`, and our Kotlin never does. Showing the
  option there would scale twice. Not tested on a device; not checked above 1.3.
- Layout at 1.0, 1.15 and 1.3 **[verified: render]**: the chat list holds. The thread header does not: the title wraps because three
  buttons crowd it. Fix: the title never wraps (ellipsis), and on a phone the search button moves into the menu.

## 7. Icons
- Decided: Material Symbols Rounded, weight 400, one inline SVG per icon, as `icons.ts` does today (a second helper for the filled
  `viewBox 0 -960 960 960` paths; the `.i` CSS draws fill, not stroke). Source: Google's `material-design-icons` repo,
  `symbols/web/<name>/materialsymbolsrounded/<name>_24px.svg` **[verified: 36 fetched]**. Apache 2.0; attribution is requested, not required:
  add a credits line to the README.
- Kept: the Gom mark (its path stays equal to `wwwroot/icon.svg`; a server test keeps them the same).
- Proposed: keep our send plane. The header's moon moves to Settings.
- Not yet paired: 26 of the 59 icons.

## 8. Motion (decided: yes, on the smallest changes too)
- Tokens (the curves come from third-party sources that disagree on "emphasized": **[not verified against m3.material.io]**): standard
  `cubic-bezier(.2, 0, 0, 1)`; decelerate `(.05, .7, .1, 1)` for arriving; accelerate `(.3, 0, .8, .15)` for leaving; durations 100 and
  200 ms (short), 300 and 400 ms (medium); a spring as CSS `linear()` where it helps. `linear()` needs Chrome 113 and `size-adjust` 92;
  Android's web view mirrors Chrome **[verified: MDN browser-compat-data]**. Replaces `--dur` and `--ease`.
- Reduced motion: opacity and colour only. Today's code already respects it (a media query and `motionAllowed()`).
- Today's animations move onto the tokens: dialog-pop, sheet, pop, rise, typing-dot, blink, fade, slide-in, the phone view transition
  and the page cross-fade, the swipe-to-reply snap-back.
- To build: the tab pill slides (Colour to Gradients, with the content shifting 24 px); the switch thumb (16 to 24 px, 28 pressed);
  sheet in 400 ms and out in 200 ms with staggered rows and a fading scrim; row press layer and ripple; dialog and popover from its corner;
  reaction picker and badge spring; double-tap heart; a new message with the list reordering (FLIP) and the count popping;
  typing and recording; swipe-to-reply spring; snackbar with Undo; sending, sent, seen; the image viewer as a container transform;
  call rings and the reconnecting banner; shared-axis list to conversation (aligned with the existing view transitions).
- Rule 9 stands (decided): loading shows nothing or "Đang tải…", no skeleton and no spinner; the rows then rise in 30 ms apart
  (260 ms, decelerate).
- Not yet shown: scroll-to-bottom, search open and close, composer growth, selection mode, emoji and sticker panels, pin, message
  delete, upload and audio progress, in-call toggles. They use the same tokens and are reviewed in their PRs.

## 9. Screens
- Chat list (decided): one container, 52 px avatars, tonal selected row (no left bar), filled count, the mute bell **beside** the count
  (alone when there is no count), the pencil stays in the bar for a new chat. No floating button.
- Desktop (decided): two rounded panes (28) on the canvas, 12 px gap; bubbles stop at 62% of the pane; mobile bubbles reach 78%.
  The right info panel at 1200 px and up is not rendered yet.
- Thread (decided): rounded container with the chat background; solid grouped bubbles; tonal quote; date chip; the composer is a pill
  with the send button always visible; the header fix from section 6.
- Message menu (decided): a modal bottom sheet (handle, reaction row, grouped actions, delete in the error colour).
- Home reload (decided): phones keep pull-down-to-reload (`pull.ts`), with the circle becoming the Material pull indicator
  (fills as you pull, locks at 72 px, spins on release) and "Thả để tải lại" kept. Desktop has no pull: F5, Settings → "Tải lại Gom",
  or the new-version bar. The bar becomes a rounded banner (sliding down 300 ms); the offline notice keeps the warning colours and slides in 250 ms.
- Not rendered yet, to follow the same tokens: image viewer, forward dialog, group panel, emoji and sticker pickers, web call screens,
  friends, onboarding, owner pages, help, what's new.

## 10. Settings (decided)
- Every part is a joined card of rows, each with a title and its current value; a choice opens a sheet. Sheet titles are centred,
  the close button is at the end, and there is a "Done".
- Appearance and language: Theme (vi "Giao diện"), Pure black (toggle), Text size (web only), Colour and background, Language.
  Pure black's note is "Saves battery on OLED screens" (vi, proposed: "Tiết kiệm pin trên màn hình OLED"). One line under the card
  (vi, proposed): "Giao diện, màn hình đen và cỡ chữ là cài đặt riêng cho từng thiết bị. Màu, nền và ngôn ngữ đi theo tài khoản."
  English: "Theme, Pure black and text size are set per device. Colour, background and language follow your account."
- No sync of theme, Pure black or text size **[verified: they live in localStorage; palette, pattern and language are on the account]**:
  a phone is often dark and OLED while a laptop is light.
- Notifications: the notify toggle; "Notifications show" (a sheet, carrying the lock-screen note); the calls toggle with its note.
- Privacy: read receipts (toggle); Blocked people (a sheet with the list and its note).
- Account: Password, Signed-in devices, Two-step sign-in (sheets); Delete account is its own red row.
- Profile, the owner parts and Storage take the same rows.
- The toggle is the existing checkbox with `role="switch"`, drawn as a Material 3 switch (52x32, thumb 16, 24 on, 28 pressed; the sizes match
  third-party implementations that cite the spec **[not checked against the official page]**). Scope `.choices` and `.pick` to Settings:
  `.pick` is also used by storage, owner and newgroup.
- Colour and background sheet: the three notes under the tabs are removed (`paletteNote`, `gradientsNote`, `patternNote` in
  `lookpicker.ts` and both string files; a missing line fails the build), so the body no longer changes height between tabs. The
  thumbnail shows the motif centred: **[verified: reproduced]** the 34 px thumb showed the top-left of a 256 px tile and missed it.

## 11. Server (one small change)
`GET /api/push/notice` gets optional `sender`, `text` and `seq`; `seq` is also returned at the "nothing" level. `PushSender.Words`
returns them beside title and body (Web Push and `sw.js` are unchanged). Tests in `NoticeTests.cs` (group, one-to-one, the "nothing" level, a
recall). No database change.

## 12. Android
- Notifications stack per conversation (MessagingStyle). The sender and conversation title come from the new fields; the person's own
  name is the localized "You" (new string `you`).
- "Mark as read" sends the newest `seq` the notification shows (kept in its extras), never "everything": **[verified]** the server clamps `seq` to the
  newest message, so the earlier `Long.MAX_VALUE` idea would have marked unseen messages read.
- Inline Reply: a request with one retry on the same client id (the server returns the stored message for a repeat **[verified]**), then
  mark read up to the shown `seq`, then the notification stays with the person's own line added, silent. A failure shows a toast and puts the
  notification back. At the "nothing" level Reply stays as it is (decided).
- The request helper forwards `Set-Cookie` to the web view's cookie jar so a renewal is not lost. Sessions last 30 days after the last use
  and never past 90 from sign-in **[verified: `PasswordService.cs`]**.
- New: `NoticeReceiver.kt` and its manifest entry; strings `reply`, `mark_read`, `reply_failed`, `you` (vi and en); `Push.isId`;
  `Notice` gains `sender`, `text`, `seq` (`org.json` null handled with `isNull`).
- The offline overlay reloads when the network returns (`ConnectivityManager` callback, `ACCESS_NETWORK_STATE`), as `offline.js` does.
- The blue square on every tap (settings rows, the back arrow, everywhere; H): very likely the web view's default tap highlight
  **[inferred]**. All three fixes go in: the CSS rule (section 4), a global focus ring, and `web.defaultFocusHighlightEnabled = false`
  (**[verified]** in the API 26 additions; `minSdk` is 31). Check on the emulator: rows, the back arrow, inputs and bubbles.
- Text size: no code; the app follows Android's font size (section 6).
- Unchanged: the call screens, their `colors.xml` and `CallColorsTest` (see section 4).

## 13. Delivery
- One stack of PRs, each about 1,500 changed lines or fewer, retargeted to `main` and merged together by H (as #199 to #211);
  repo rule: one branch and one PR per change; each carries one type label (`enhancement`, `documentation`, ...).
- Estimated **[inferred from file sizes]**, insertions plus deletions, images and fonts excluded; about 6,600 in all (range 5,300 to 7,500), 14 PRs
  (15 if PR 7 is split), roughly 100 to 140 files. For calibration, the last 14 merges changed 1 to about 374 lines each.

| # | PR | Lines |
|---|---|---|
| 0 | This record, the decisions lines, the `next-session.md` pointer | ~110 |
| 1 | Tokens, type, px to rem, font, focus and tap highlight | ~600 |
| 2 | Icons and attribution | ~200 |
| 3 | Motion tokens and today's animations | ~400 |
| 4 | Shared components: rows, switch, segmented button, sheets, dialogs, buttons | ~500 |
| 5 | Chat list, desktop panes, home reload | ~600 |
| 6 | Thread, composer, message menu, reactions, the header fix | ~900 |
| 7 | Settings and the colour sheet, with the text-size option | ~1,100 |
| 8 | Other pages A: sign-in and sign-up, join, welcome, help, what's new | ~600 |
| 9 | Other pages B: owner, storage, info panel, new group, web call screens | ~700 |
| 10 | Server: notice fields | ~140 |
| 11 | Android: notifications, retry, outline | ~330 |
| 12 | Docs, design notes, mockups and their HTML sources | ~350 |
| 13 | Release 3.0.0 | ~80 |

- The server PR deploys before the APK ships (the app treats the fields as optional, so the order is safe either way).
- Release: **3.0.0, a major** (decided; `v2.0.0` and `v2.1.0` exist **[verified]**). Amend `docs/releases.md`, Major bullet: add "a complete
  redesign of the look". Android version code 30000 (major x 10,000, **[verified]**). The release PR is made only after H has deployed and tested
  the stack, one complete PR with no drafts and no small doc follow-ups. The build VM builds the APK; the emulator is run first.
  Internal testing, then promotion to the closed track `alpha`, as `gom-build <tag> publish` does. Play release notes: 500 characters at most.
- Docs to update in PR 12: `design/design-notes.md` (new tokens and rules; rule 9 stays), the mockups (`design/mockups`, `design/source/*.html`),
  `docs/android.md`, `docs/architecture.md` where it describes the front end, `README.md` (credits), the in-app "what's new".

## 14. Checks
- The contrast test on the stylesheet (4.5 to 1) stays green; run `npm run build` first (a stale `wwwroot/css/gom.css` makes `AppearanceTests` fail).
- Script tests: `settings.test.ts`, `language.test.ts`, `account.test.ts` (the password and delete forms exist only while their sheet is open),
  plus new ones for the toggle, the text-size option and the sheets; each new test is run once against deliberately broken code
  and must fail. Android: `RulesTest` for `Notice.parse` with the new fields. The notification APIs cannot be tested on the JVM.
- Layout at phone and desktop width in Chrome and Firefox; WebKit (the `pw` box is gone; recreating it is H's call); reduced motion; a long
  Vietnamese string in every row; text size 1.0, 1.15, 1.3.
- Android: the emulator on the build VM with a logcat check before any APK reaches H: the notification stack, Mark as read, Reply, the
  retry, the outline.

## 15. Not doing (decided)
Syncing theme or Pure black; the Gallery folder for saved pictures; App Links for invites; a photo-picker change; Google's web components;
Material's colour generator; a skeleton for loading; a floating "new message" button; a text-size option inside the Android app.

## 16. Open
- Proposed, awaiting H: the Vietnamese strings (Pure black's note, the per-device line, the remaining row names); keeping our send plane; moving the
  moon to Settings; the pull indicator's exact threshold.
- Unknown: the 26 unpaired icons; Material's list-row (72 px) and sheet (28 px) dimensions against the spec; the outline's cause until the emulator
  run; text scale above 1.3; the two-step QR flow inside a sheet; password managers in a dialog; `linear()` on an old web view (it falls back to
  the default curve); the animations on a real phone; WebKit.

## 17. Where the previews were
Static previews were rendered on the real `gom.css` during planning (chat list and thread on desktop and mobile, settings parts, motion
demos, the typeface specimen, text sizes, home reload). They are not kept in the repository (each is over 300 KB with the CSS inlined).
