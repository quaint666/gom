# The 3.0.0 redesign: Gom's own look

Planning record, 2026-12-07 to 2026-12-09, and what was built. **Released as 3.0.0 on 2026-12-10**: part A (#353 to #365), the look (#366 to #402, then #410 and #411), stickers for everyone (#405 to #407, #414), the Android notifications (#408) and the sweep (#420, #421). What was planned and is not built or not tried is in section 14. **Decided** means H agreed; **as drawn** means it is in the drawings and
H has not objected, but did not rule on it; **open** is listed in section 14. Claims are marked **[verified]** (seen in code or real
output), **[stated]** or **[inferred]**, as in `next-session.md`.

The first plan (Material 3 with Gom's flavour, 2026-12-07) was dropped the same day: it outshone Gom **[stated]**. Its server and Android
parts stand and are sections 9 and 10. The old text is in this file's history.

The drawings (static screens, and a page where the movements can be tried) are kept outside the repository **[stated]**. This file is what a
build works from.

## 1. What it should feel like (decided)
- First a chat and calling app for family and friends; the interface stays out of the way.
- A home from a Vietnamese city, 1970s to 1990s, carried by quiet details: floor tiles, a folding iron gate, home motifs. No
  illustrated scenery.
- Principles: for our own people (no feed, strangers or follower counts); a room is a place, it stays where you put it; closer without
  new chores; anyone at home can find the way; it looks like it came from home.
- No online presence or status.

## 2. Colour (decided)
Five fixed pairs replace the palettes and gradients: **Ngọc** (default), **Lá**, **Trời**, **Mận**, **Nghệ** (codes `ngoc`, `la`, `troi`, `man`, `nghe`). Đào was too close to the danger red (0.05 apart in OKLab), so it became Mận, a plum. Nobody can choose an
unreadable combination. A conversation's pair is the same for everyone in it and anyone in it may change it; your default is on your
account; light, dark and pure black are per device.

| Pair | Light wall / pattern | Your bubble and filled buttons | Accent in dark |
|---|---|---|---|
| Ngọc | `#DCEFE6` / `#C0DED1` | `#2F6F66` | `#80C2B5` |
| Lá | `#DFEDDC` / `#C6DCC1` | `#3D6B35` | `#9CCB8E` |
| Trời | `#DDE8F0` / `#C3D6E4` | `#2C5F88` | `#8FC1E8` |
| Mận | `#F0DFE9` / `#E2C6D5` | `#7B3B6A` | `#E2A7D1` |
| Nghệ | `#F2E6C4` / `#E4D29E` | `#7C5A0E` | `#E0BC6A` |

- Mận's dark values are a first pass by turning the hue of the others; they pass the contrast test but have not been judged by eye on a screen.
- A pair is one whole set of tokens (`[data-palette="man"]` in `00-tokens.css`: paper, words, accent, light and dark), so a conversation that carries its own pair, and a pure black set per pair, take all of it. Your bubble is the deep colour in every mode (`--out`), white words on it.
- Light, every pair: page `#F5ECDC`, surface `#FDF9F1`, soft `#EADFCB`, line `#E4D8C2`, control edge `#8A7F6B`, text `#26231F`, quiet
  text `#5E574D`, danger `#9A2C1E`.
- Dark takes your colour all through, noticeable and not loud:

| Pair | Page and wall | Surface | Soft | Line | Edge | Quiet text | Pattern | Home card |
|---|---|---|---|---|---|---|---|---|
| Ngọc | `#101818` | `#1E2B2A` | `#2B3C3A` | `#314140` | `#778E8B` | `#B3C2BE` | `#223130` | `#1E453D` |
| Lá | `#111810` | `#202B1E` | `#2E3D2C` | `#344331` | `#7C8F78` | `#B6C3B0` | `#233021` | `#2A4531` |
| Trời | `#0F171F` | `#1C2936` | `#2A3A4B` | `#2F4152` | `#748AA1` | `#B2BFCD` | `#1F2D3D` | `#263E55` |
| Mận | `#1A1218` | `#2D212B` | `#402F3C` | `#473542` | `#957E8E` | `#C8B9C1` | `#30252E` | `#4B3246` |
| Nghệ | `#19150A` | `#2C2515` | `#3E341E` | `#453A22` | `#948564` | `#CABDA0` | `#2F2817` | `#4C3D12` |

- Pure black: page and wall `#000000`; surfaces, soft and lines are the dark ones mixed about 70 to 75% over black.
- Filled buttons keep the deep colour with a white label in every mode.
- The logo, icons and theme colour move from `#3F6B57` to Ngọc's `#2F6F66`; the mark keeps its shape.
- Home's background is the surface colour (near-white in light), on a phone and in the computer's left column.
- The sliding pill (section 6) is the accent at 18% over the surface.
- Settings icons are coloured by kind, white picture, same in every mode: notices `#A8453A`, looks `#8A6212`, privacy and safety
  `#2C5F88`, people `#3D6B35`, the app itself `#566270`.
- Contrast was computed for these in the drawings: text 4.5 to 1, controls 3 to 1 **[verified there, not in the app]**.

## 3. Backgrounds (decided)
Twelve replace the 34: Trơn, Gạch men hoa, Gạch bông, Đá mài, Hoa chanh, Nón lá, Bánh chưng, Bánh trung thu, Hoa sen (an open flower),
Hoa mai, Hoa đào, Bát cơm. The floor tiles repeat densely and are drawn fainter (about 70%). Built 2026-12-09: codes `plain`, `men`, `tiles` (Gạch bông), `terrazzo`, `chanh`, `nonla`, `banhchung`, `drum` (now Bánh trung thu; the art is still the drum's), `lotus`, `blossom` (Hoa mai), `dao`, `rice` (Bát cơm); the tile files are in `wwwroot/patterns`, and the three washes are gone. The mark and icons moved to Ngọc's colour (`design/icons.py`).

**Today's choices** (24 colours, 18 gradients, 34 backgrounds): every colour choice is reset to the default, Ngọc, on the account and on each
conversation and member (decided 2026-12-09: users will not mind; migration `FivePairs`, since folded into `Initial`). Eight backgrounds carry over (Trơn, Gạch bông, Nón lá, Bánh chưng,
Trống đồng as Bánh trung thu, Hoa sen, Hoa mai, Bông lúa as Bát cơm); the rest become Trơn.

## 4. Type, space and access
- Be Vietnam Pro stays (decided): drawn for Vietnamese. No font change.
- Message text 16 px, line height 1.5 (room for stacked tone marks), nothing under 13 px (decided).
- Targets at least 44 by 44 px. 4 px grid. Corners: 8, 16, 24 (sheets) and round, nothing else; the drawings' 12, 20 and 26 snap to
  these (decided).
- No web text-size setting (decided).
- Bottom bar icons are filled, the chat one being Gom's mark; every other icon is outline (decided).
- The last bubble of a turn has the mark's tail; the typing dots are the mark's three, big to small, beside the words (decided).
- Never colour alone; a visible focus ring everywhere; every icon button has a spoken name; menus close with Escape.
- Nothing is reachable only by an unfamiliar gesture. Press and hold for the message menu stays (decided: a tap stays free for photos
  and links); every drag has a menu that does the same.
- `CallColorsTest` compares Android's `call_` colours with the stylesheet's tokens **[verified]**: change both and the test together,
  or keep those tokens.

## 5. Screens (decided unless marked)
**Home.** The top row, then **Bảng tin** (the announcement channel, renamed from "Thông báo") as a slim row, then up to four pinned
cards, then the list. Cards: two to a row, a lone last card takes the whole row; round faces for people, square for groups. A bar at the
foot: Trò chuyện, Danh bạ, Cài đặt. Trò chuyện, Danh bạ and Cài đặt share one top row. On a computer this is the left column.

**Built in the Home PR:** the notice board row (Bảng tin, in your colour), pinned chats as cards in the colour they carry (own, else shared, else yours), "Nội dung đã ẩn", the menu's "Màu và hình nền" (sheet opening on "Chỉ mình tôi"), "Ẩn/Hiện nội dung" and "Chuyển lên trước/xuống sau" (the menu's way of dragging). **Not built yet:** dragging a card onto another with a finger or mouse, the lifted look while holding, and "Gọi" in the card menu.

**Pinned cards** can be dragged onto each other to swap, on phone (hold, then drag) and computer. Holding lifts the card and shows
its menu; moving then drags it. The menu: Gọi, Đánh dấu đã đọc, Tắt thông báo, Màu và hình nền, Ẩn nội dung, Di chuyển, Bỏ ghim.
The chat's ⓘ page offers the card's actions too, so none needs a gesture. A new pin goes to the end. The undo bar stays until the
next press. Cards have one size; only a lone last card is wide.

**Colour and background** are one sheet, "Chỉ mình tôi" (default) or "Mọi người", covering both. Your own choice dresses the card
and the chat for you only, and stays when the shared one changes until you pick "Theo chung".

**Chat.** Bar: **+** (Ảnh và video, Tệp), the field with emoji inside, then microphone or send. Marks: one tick "Đã gửi" and two "Đã nhận" on a message of yours; "Đã xem" is one line under the newest message of the conversation, only when that message is yours and has been read, with the reader's picture (H changed it from Gom's logo, after seeing it); a group says "Đã xem bởi N" (changed 2026-12-09, after Zalo and Messenger).
On a computer the header, messages and bar share the same side edges (12 px); bubbles stop at about 560 px.

**Built in the chat PR:** the wall in the pair's colour, bubbles without tails, 16 px corners, the "+" menu (pictures and videos, a file) before the field with the emoji inside, the typing row's spacing (4 above, 6 below, 4 at the bar's foot), shared 12 px side edges and 560 px bubbles on a computer. Not built: the header words ("Gọi", "Thông tin"; open), the lifted look when holding a message.

**Messages from outside** ("Chia sẻ đến…") stay different from forwarding: one tap picks a chat, nothing is sent until you press send.

**Calls** keep the placement of the Android call screen; on a computer a box over the dimmed app.

**Sign-in and the other pages before it** sit behind a full-width iron folding gate; "Quên mật khẩu?" beside the password label; one
line of small links. The show-password control is an eye icon only.

**Built in the behaviour PR (2026-12-09):** the sign-in foot as drawn (hairline, "Xin tham gia" button, the two small links on one line, at the foot of the window; the same on sign-up and the invite page).

**Settings.** Profile card headed by your cover picture (at the app's 1600 by 600 shape; your wall and floor when you have none), then
"Cá nhân", "Chủ nhóm Gom", "Ứng dụng". Switches stay in place; a choice among several opens its own page; "Màu và hình nền" has a live
preview. "Nhãn dán của tôi" is a new row.

**Built in the pages PR:** Settings icons coloured by kind, the help and privacy pages folded (this device's help part and the policy's first part open), and every stylesheet part but the calls' now follows the style test. Not built: the cover-headed profile card, the storage clean-up pages, the invite buttons, the disappearing-messages page, the two-step authenticator-first setup, and the public pages' gate look (that comes with the sign-in gate).

**Built in the gate PR:** the iron folding gate across the top of the pages before sign-in and the public Help and Privacy (decoration; `wwwroot/gate.svg`), no buttons on the minimised call bar (a tap anywhere brings the call back; it is ended from the full screen), and the calls' stylesheet under the style test, so every part now is. Not built: "Quên mật khẩu?" beside the password label (there is no self-service reset to point to), the one-shape questions and their new cases (locking an account, revoking an invite, deleting a contact letter), the empty screens' wording, and the sign-in links on one line.

**Built in the small-things PR (2026-12-09):** the words "Gọi" and "Thông tin" under the call and info icons of a chat (H: every width), "Quên mật khẩu?" beside the password label opening a note to ask the owner for a reset link (no self-service reset exists), filled icons for the three places at the foot, and the one-shape question (`question()` in `ui.ts`) for locking an account, revoking an invite, deleting a contact letter and the install-file question.

**Built in the contacts PR (2026-12-09):** Contacts as list and detail (H, after four renders): the list has one search row with a single "+" (add a friend, new group), the sliding Bạn bè | Nhóm choice, one tinted row for waiting requests, rows the size of the chat list's; the right-hand pane holds a friend's page (wallpaper 220 px, picture 100 px, name, ID, about, round "Nhắn tin" with its word, "Nhóm chung" unfolding in place, "Xóa bạn" and "Chặn" in a list of their own, each asking in the one-shape question), the add-a-friend form or the requests. Built after it (links PR): "Gọi" and "Ảnh, video và tệp" on the friend's page and "Gọi" in a chat's menu (a chat opens straight into a call with `?call=1`, or its information with `?info=1` / `?info=media`). Built after it (drag PR): pinned cards can be dragged (mouse; finger after a short hold) with a lifted look. Built after it (settings PRs, one each): the cover-headed profile card; storage's two clean-ups on pages of their own; the invite choices as buttons; the disappearing-messages page with its warning in the open; two-step setup that opens the authenticator app first on a phone. Built last (one-page PR): Chats, Contacts and Settings are one page; changing place loads nothing and slides (left column) and fades (right). Not built: Part C (stickers, Android, release 3.0.0).

**Questions** (one shape): what it is, the thing itself shown, what happens, a button named for the act, the way out under it. A sheet
on a phone, a box on a computer. New questions before locking an account, revoking an invite and deleting a contact letter (each happens
at one tap today **[verified]**). A leader who tries to leave a group gets a button to choose the next leader.

**Empty screens:** words, and a button where there is something to do; the Gom mark alone on the first-day ones.

**Other pages** as drawn: storage's two clean-ups get their own pages; invite choices are buttons; help folds the other devices; privacy
gets a contents list; disappearing messages gets a page with its warning in the open; two-step setup on a phone offers the
authenticator app before the QR code; a person's card puts "Nhắn tin" first and "Xóa bạn", "Chặn" at the bottom.

**Scrollbars:** none visible on phones; thin on computers.

## 6. Movement (decided: every small thing, not showy)
Nothing longer than 200 ms, one thing at a time, no bouncing, and only waiting things repeat (recording, typing, loading, ringing).
With less motion asked for, things change without moving.

| What | How | Time |
|---|---|---|
| Press | darkens at once (16% tint), buttons shrink to 97% | eases back 150 ms |
| Mouse over | 8% tint fading in; it must not grow from the edges | 100 ms |
| One sliding pill | bottom bar, tabs, choice buttons, emoji and sticker tabs, pack row | 180 ms |
| Switch | the knob slides, the track fills, a tick shows when on | 150 ms |
| Phone: opening or leaving a chat or page | fade, replacing today's slide | 150 ms |
| Computer: choosing a chat or column | none | |
| Computer: the information panel | eases in, the chat narrows with it; ⓘ stays lit | 180 in, 150 out |
| Sheet | slides up, slides down | 200 / 180 ms |
| Box or small menu | fades in from 96% | 120 ms |
| Photo viewer | fades in and out | 150 / 120 ms |
| New message | rises 6 px | 180 ms |
| Reaction | pops | 150 ms |
| Holding a message | it sinks a little, then the menu | 450 ms |
| Pinning, unpinning | the card grows in or shrinks away, others slide | 130 then 200 ms |
| Swipe to reply | as today | |
| Changing mode or colour | at once | |

Built in the controls PR: the phone's chat and page now fade (150 ms), the info panel eases in at 180 ms, menus and dialogs pop from 96%, a focus ring is global, hover is an 8% tint and press 16% (`10-base.css`, `50-motion.css`). The sliding pill, switch and pin movements come with the parts that have them.

Cost: the pages already cross-fade; only a phone's chat has its own slide (`slideThread` and four view-transition rules in
`50-motion.css`), so fade is mostly deleting them. This was the plan; the notes above say what shipped. Easing: today's `cubic-bezier(.2, .7, .2, 1)`.

## 7. Stickers (decided)
- Anyone makes packs from their own pictures; no approval; no importing other apps' packs. 10 packs a person, 100 stickers a pack.
- A pack is found by being sent one of its stickers: a tap shows its name, maker and stickers, with "Lưu bộ này" or "Bỏ lưu". Saving
  is per account. The picker order: recent, your own and saved (newest first), then Gom's.
- Beside the open pack's name in the picker: "Bỏ lưu" (with undo), "Sửa" for your own, "Ẩn" for a standard one.
- A maker deleting a pack takes it out of everyone's picker; stickers already sent still show.
- The owner sees every pack and its maker, not who saved or sent it; may remove one entirely (sent ones then say "Nhãn dán đã bị gỡ");
  may make one of their own standard for everyone. The owner's per-person and per-chat choice goes; people already chosen start with
  the pack saved.
- The server must check that someone can see the message before showing them its pack **[inferred: the repository's membership rule]**.
- The making screen and `/privacy` say the owner can see every pack. In the encryption plan the sticker's code is encrypted but nothing
  encrypts the picture, so the server could read personal stickers even from encrypted chats **[inferred from `encryption.md`]**.

## 8. What a build has to change besides the look
- A colour and background of one's own per member and conversation, and hidden words per card.
- Read means the chat is open, the window is in front and the message is on screen.
- A delivered state for "Đã nhận", and the read and notification faults listed in `next-session.md`.
- Four pins, not five (`MaxPinnedConversations` is 5 **[verified]**); a stored pin order (today the latest pin is first **[verified]**).
- Stickers: ownership, saving and hiding, the owner's removal, the pack shown from a message.
- Stop the 90-day sign-out for a device in daily use (decided). QR sign-in stays with the encryption session.
- Resetting today's colour choices and mapping the backgrounds (section 3), per account and per conversation.
- The in-chat search very likely shows two ✕ in Chrome (the browser's and Gom's) **[inferred, not tried]**.

## 9. Server (one small change, from the first plan)
`GET /api/push/notice` gets optional `sender`, `text` and `seq`; `seq` is also returned at the "nothing" level. `PushSender.Words`
returns them beside title and body (Web Push and `sw.js` are unchanged). Tests in `NoticeTests.cs` (group, one-to-one, the "nothing" level, a
recall). No database change.

## 10. Android (from the first plan)
- Notifications stack per conversation (MessagingStyle). The sender and conversation title come from the new fields; the person's own
  name is the localized "You" (new string `you`).
- "Mark as read" sends the newest `seq` the notification shows (kept in its extras), never "everything": **[verified]** the server clamps `seq` to the
  newest message, so the earlier `Long.MAX_VALUE` idea would have marked unseen messages read.
- Inline Reply: a request with one retry on the same client id (the server returns the stored message for a repeat **[verified]**), then
  mark read up to the shown `seq`, then the notification stays with the person's own line added, silent. A failure shows a toast and puts the
  notification back. At the "nothing" level Reply stays as it is (decided).
- The request helper forwards `Set-Cookie` to the web view's cookie jar so a renewal is not lost. Sessions last 30 days after the last use
  and never past 90 from sign-in **[verified: `PasswordService.cs`]** (the 90 is to be lifted for a device in daily use, section 8).
- New: `NoticeReceiver.kt` and its manifest entry; strings `reply`, `mark_read`, `reply_failed`, `you` (vi and en); `Push.isId`;
  `Notice` gains `sender`, `text`, `seq` (`org.json` null handled with `isNull`).
- The offline overlay reloads when the network returns (`ConnectivityManager` callback, `ACCESS_NETWORK_STATE`), as `offline.js` does.
- The blue square on every tap (settings rows, the back arrow, everywhere; H): very likely the web view's default tap highlight
  **[inferred]**. All three fixes go in: `:root { -webkit-tap-highlight-color: transparent }`, a global focus ring, and `web.defaultFocusHighlightEnabled = false`
  (**[verified]** in the API 26 additions; `minSdk` is 31). Check on the emulator: rows, the back arrow, inputs and bubbles.
- Text size: no code; the app follows Android's font size.
- Unchanged: the call screens, their `colors.xml` and `CallColorsTest` (see section 4).
- **Built in #408** (2026-12-10), all but the last item of the first bullets: stacked notifications with Reply and "Đánh dấu đã đọc", delivery reported from the push alone, the chat looked at not announced, the cookie renewal and the offline screen that goes when the network returns. **Seen on an emulator on 2026-12-10, against production with a real push [verified]:** the notification (sender, text, both actions), Reply reaching the server and showing as "You" in it, Mark as read clearing the notification and marking only what it showed, the offline screen and its reload. **Not built:** clearing a notification already read on another device (it needs a push from the server). **Not seen:** the delivered tick from a push alone, the chat on screen staying quiet, the cookie renewal, a phone (only an emulator).

## 11. Delivery
- PRs of about 1,500 changed lines or fewer, one type label each. Order (H, 2026-12-09):
  - **A, straight to `main` one at a time**, the current look unchanged: delivery fixes; the `chat.ts` split; delivered state; pin
    order and four pins (the oldest of five is unpinned); your own colour, background and hidden words per chat; notification fields
    and no 90-day sign-out.
  - **B, stacked and merged together**, retargeted to `main` first: colour tokens and the five pairs; controls and movement; shell;
    Home; chat; Settings and other pages; sign-in, questions, empty screens, calls.
  - **C:** sticker packs, Android, then the release.
- The server PR deploys before the APK ships.
- Release: **3.0.0, a major** (decided). Amend `docs/releases.md`, Major bullet: add "a complete redesign of the look". Android version
  code 30000. The release PR is made only after H has deployed and tested the stack. The build VM builds the APK; the emulator is run
  first. Internal testing, then the closed track `alpha`. Play release notes: 500 characters at most.
- Docs to update with the build: `design/design-notes.md`, the mockups, `docs/android.md`, `docs/architecture.md` where it describes
  the front end, `README.md`, the in-app "what's new".
- Code organisation: one stylesheet file per component, holding its states, widths and movement; one declaration per line; widths
  600, 900 and 1200 px unless a screen needs another. A component moves into its own file in the PR that restyles it.
- `pages/chat.ts` is one function with 55 shared variables, so it cannot be split by moves alone. It becomes `createX(page)` features
  with private state in `Scripts/chat/`, shared data in `chat/store.ts` and shared pieces in `Scripts/ui/`, before the new look;
  Settings, owner and friends are split in the PR that restyles each.

## 12. Checks
- A style test fails on a colour outside the tokens file, a corner or text size that is not a token, text under 13 px, `!important`,
  or movement over 200 ms (waiting ones excepted): `StyleRulesTests`, written 2026-12-09. It skips the parts listed in `NotYet`; each PR that restyles a part takes it off the list. No linter.
- The contrast test on the stylesheet stays green; run `npm run build` first.
- Script tests for what changes, each run once against deliberately broken code. Android: `RulesTest` for `Notice.parse`.
- Chrome and Firefox at phone and desktop width; WebKit; reduced motion; long Vietnamese strings; large text.
- Android: the emulator with a logcat check before any APK reaches H.

## 13. Not doing (decided)
Material 3 as a specification, Google Sans Flex and Material Symbols (the first plan); online presence; gradients; importing sticker
packs; syncing light, dark or pure black between devices.

## 14. Open, and not tried
- **Not built, from this plan:** clearing a notification that was read on another device (section 10); the installed app's icon and splash recoloured (not checked); the first plan's Material parts (dropped, section 13).
- Kept as today, only recoloured: the pull-to-reload circle, the new-version bar, the offer to turn on notifications, the
  new-messages divider, the double-tap heart (decided).
- Icons: today's line set plus a few new ones for Settings and stickers, as drawn.
- Not tried at all: a real phone, a finger's hold and drag, a screen reader, WebKit. Keyboard use only for a few menus and the viewer.
