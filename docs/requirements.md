# Requirements

What Gom must do, and what it must not. One place, so that every test can be traced to a line here, and a line here with no test is a visible gap.

## How to read this

- **MUST**, **MUST NOT**, **SHOULD**, **MAY** as in RFC 2119. A MUST or MUST NOT is checked by a test; a SHOULD may be left out for a stated reason.
- Each line has an **ID** (`AREA-n`, never reused, never renumbered), the requirement, and its **source**: a dated line of `docs/decisions.md` (`D 2026-11-25`), a rule of `design/design-notes.md` (`R13`), or `CLAUDE.md`. A line with no written source is marked **[assumed]** and is a question for the owner until it is confirmed or struck.
- A later decision replaces an earlier one; this file states what is true now. A requirement that is dropped stays as a struck line with the reason, so a test that names it fails loudly.
- Tests carry the ID: a browser or desktop test is named `it('ACC-6: …')`, a server test has `[Trait("Requirement", "ACC-6")]`, an Android test or a shell check has a `Requirement: ACC-6` comment. A test no line describes says why it has none (`no requirement: …`). `node tools/check-requirements.mjs` (run by CI) fails when a test names an ID that is not here, when an ID is used twice, and when a requirement has no test or a test names no requirement and is not already listed in `tools/requirements-baseline.json`; that list only shrinks. `--strict` fails on everything still listed, and is switched on for CI when the rehaul has reached every area. A `[planned]` line needs no test, nor does a line marked `[no test: why]`, one that no test run can show.
- What is *not* here: how it looks (`design/design-notes.md`), why it was chosen (`docs/decisions.md`), how it is built (`docs/architecture.md`). Here only what the system does, observed from outside.

**Areas:** ACC, INV, FRD, GRP, MSG, DLV, SEC, UX, NOT, CON, MED, SET, OWN, CAL, PLT, OPS, THR and E2E (planned). Sources read in full: the decision log, the product rules, `CLAUDE.md`; the other documents are listed in the last section. A line marked **[to check]** has two sources that disagree and a person must say; **[planned]** is decided and not built.

## ACC — Accounts and signing in

- ACC-1  A person MUST be able to sign in with a Gom ID and a password. (D 2026-11-24)
- ACC-2  A Gom ID MUST be lowercase letters, digits and underscore, 3 to 20 characters, unique ignoring case, with reserved words refused. (D 2026-11-24)
- ACC-3  A Gom ID MUST NOT change. (D 2026-11-24, R11)
- ACC-4  A person MUST have a display name (a nickname) that defaults to the Gom ID and that they can change; others see the name, never the ID unless friends. (R11, D 2026-11-24)
- ACC-5  A password MUST be at least 10 characters, at most about 128, with no composition rules and spaces allowed; the most common passwords MUST be refused. (D 2026-11-24)
- ACC-6  Sign-in attempts MUST be slowed per Gom ID and per address and MUST NOT lock anyone out for good. An ID that does not exist MUST cost the same time as one that does. (D 2026-11-24, D 2026-11-25)
- ACC-7  The sign-in error MUST NOT say whether the Gom ID exists. (R10)
- ACC-8  A session MUST be held on the server: the cookie carries a random token and the database only its hash. A person MUST be able to see and end their own other sessions. There MUST be no longest session by default: a device used at least every 30 days stays signed in. Sessions and links that ended MUST be deleted 30 days after. (D 2026-11-24, R11, D 2026-12-09)
- ACC-9  Only the owner resets a password, with a one-use link valid for 24 hours. (D 2026-11-24, R11)
- ACC-10  Changing a password MUST end the person's other sessions and close their other open connections. (D 2026-11-24)
- ACC-11  A person MAY turn on two-step sign-in in Settings. With it on, a right password MUST lead to a second step that asks for the 6-digit code, and the password MUST be sent again with the code. A wrong code MUST be refused without signing in. Turning it on or off MUST need the code and the password. (R19)
- ACC-12  The owner MAY lock and unlock a member. Locking MUST end all their sessions and block signing in, MUST delete nothing, and MUST NOT be possible for the owner. (D 2026-11-24)
- ACC-13  Anyone except the owner MAY delete their own account by typing their own Gom ID ("@" and capitals are forgiven). What they said MUST stay, under the name "Tài khoản đã xóa". Their friendships, group places, sign-ins and devices MUST go; a leader's role MUST pass on; one-to-one chats with them MUST stay readable and closed to writing; the Gom ID MUST NOT be given to anyone again; signing in with it MUST fail exactly as a wrong password does. (R12, D 2026-11-25)
- ACC-14  Each person MUST have a language (Vietnamese by default, or English), chosen in Settings and kept for all their devices. Before anyone signs in, an English browser MUST get English and every other Vietnamese. (D 2026-11-25)
- ACC-15  The Gom ID field MUST be made without capital letters, autocorrect or spellcheck. (`ui.ts`) [assumed: written only as a code comment]
- ACC-16  After signing in, a page MUST go only to a path on this site (`?next=`), never to another address. (D 2026-11-24)
- ACC-17  A page that needs a person MUST send a signed-out visitor to sign-in and bring them back to the same place afterwards; the server MUST do it at once for Chats, Contacts and Settings, so no empty page shows first. A signed-in person opening sign-in MUST be sent to where they were headed. An address that is no page MUST go to `/`. (D 2026-11-24, D 2026-12-09)
- ACC-18  A person who asked to join and is not yet let in MUST see only the waiting screen, whatever page they open, and MUST be able to take the request back. (D 2026-11-25)

## INV — Invites and joining

- INV-1  Only the owner MUST be able to invite. (R2, D 2026-11-24)
- INV-2  An invite link MUST work for 1, 7 or 30 days (1 to 30 allowed) and let in 1, 10 or any number of people (1 to 100 allowed); with no choice, 7 days and 10 people. (D 2026-11-24)
- INV-3  The owner MUST be able to revoke a link that still works; people who already came MUST stay. The link MUST be shown once only (the server keeps its hash). (D 2026-11-24)
- INV-4  Of many people using the last places of a link at once, exactly that many MUST get in and the others MUST leave nothing behind. (D 2026-11-24)
- INV-5  Joining MUST add nobody to a group, unless the owner made the invite add whoever joins to one of their groups. (R2)
- INV-6  Everyone who joins by a link or an approval MUST be a friend of the owner. (D 2026-11-24, D 2026-11-25)
- INV-7  A person MAY ask to join only while the owner has opened requests (closed by default). The request MUST carry a note of 1 to 200 characters. At most 20 requests MUST wait at once, and requests MUST be slowed per address. (D 2026-11-25)
- INV-8  A waiting request MUST NOT be found by Gom ID, appear on the member list or receive a reset link. (D 2026-11-25)
- INV-9  The owner MUST be able to approve (the person becomes a member and the owner's friend), refuse (the person can still sign in and is told) or delete a request (the Gom ID is free again). The owner's devices MUST be told of a request, and MUST NOT be sent its note. (D 2026-11-25)
- INV-10  An invite, or an approval, MAY add the new person to one of the owner's groups (one they lead or are a deputy of), as an addition by the owner; the account MUST still be made when the group step cannot be (full, banned, no longer theirs). (D 2026-11-28)
- INV-11  A new account MUST see the welcome page once, after joining by invite or when the waiting page finds the request approved; it MUST say invite only, history on its own server, the group it was put in, and the way in. (D 2026-11-28)
- INV-12  An invite or reset link that no longer works MUST show a page saying so, with a way to sign in. (H 2026-12-17)

## FRD — Friends and blocking

- FRD-1  A friend request MUST be made by exact Gom ID or by a link; there MUST be no list of matches and no lookup by phone number. (R1, D 2026-11-24)
- FRD-2  A request MUST be accepted before it makes a friendship. The person asked MUST be told on every device and an open page, and MUST be able to accept, decline or block. Declining MUST be quiet; accepting MUST tell the asker. (R1)
- FRD-3  Asking someone who already asked you MUST make you friends at once. A declined or cancelled request MUST leave no trace and MAY be made again. (D 2026-11-24)
- FRD-4  Opening a friend link MUST NOT change anything: a button MUST be pressed first. Signed out, it MUST go to sign-in and come back. (D 2026-11-24)
- FRD-5  Blocking MUST end any friendship or request between two people. The blocked person MUST NOT be able to tell: their request looks sent, and is stored and shown as waiting only to the one who blocked, if they unblock. (D 2026-11-24, D 2026-11-25)
- FRD-6  A person MUST NOT be able to ask someone they have blocked until they unblock them. (D 2026-11-24)
- FRD-7  A locked member MUST drop out of every friend list. (D 2026-11-24)
- FRD-8  A one-to-one conversation MUST be startable only between friends, and a pair MUST have only one. After an unfriend or a block it MUST stay in both lists with its history, and sending MUST stop. (D 2026-11-24)
- FRD-9  Unfriending and blocking MUST ask first. (D 2026-11-24)
- FRD-10  A friend request MUST never be left unseen: the person asked MUST get a number on the contacts icon, a notice with "Xem" on an open page and a push on every device (not when they blocked the asker). It MUST open as Gom's own person card (cover, picture, how they found you, "Giới thiệu") with Chấp nhận, Từ chối and Chặn (asking first). Accepting MUST tell the asker and make the pair's one-to-one conversation so each is in the other's list. (D 2026-12-06, R1)
- FRD-11  Joining by an invite link, and asking someone who already asked you, MUST still make friends without an answer. (D 2026-12-06)
- FRD-12  A person whose friend request waits for my answer MUST be seen by me (their picture and cover) unless I blocked them; the one who asked MUST see nothing of the other until they accept. (D 2026-12-15)

## GRP — Groups

- GRP-1  Any member MUST be able to make a group from their own friends: a name of 1 to 60 characters, at least one other person, at most 50 in all. (D 2026-11-24)
- GRP-2  Members who are not friends MUST see each other's name and picture and MUST NOT see the Gom ID. They MAY ask each other to be friends from inside the group, and only while they share it. (R3, D 2026-11-24)
- GRP-3  Adding to a group MUST offer only the adder's own friends; a stranger, an unknown ID and a locked member MUST all be refused the same way. (R3, D 2026-11-24)
- GRP-4  The creator MUST be the leader and MAY name deputies. The leader and deputies MAY remove members; a deputy MUST NOT remove the leader or another deputy; only the leader MAY name deputies, hand leadership over or end the group. The leader MUST hand over before leaving. (R3, D 2026-11-24)
- GRP-5  A new member MUST see only what is said after they joined, in history, sync, search, the list preview and the unread count. (D 2026-11-24)
- GRP-6  A removed member MUST keep nothing (the group leaves their list, they cannot read or send); added again, they MUST see only what comes after. (D 2026-11-24)
- GRP-7  Leaving a group MUST ask twice. A one-to-one chat MUST NOT be leavable. (D 2026-11-24)
- GRP-8  The leader MAY require approval for adding people: then a plain member's add only asks; the leader and deputies approve or decline by name, and the asker MAY take their own request back. Removing a person MAY ban them until the leader lifts it. (D 2026-11-24)
- GRP-9  The leader and deputies MAY rename a group (1 to 60 characters); everyone in it MUST be told. (D 2026-11-24)
- GRP-10  A group's thread MUST show a notice for someone added, removed, leaving or a rename. A notice MUST NOT be answerable, editable, recallable, reactable, pinnable, hideable or searchable, MUST NOT count as unread and MUST NOT move the conversation up the list. (D 2026-11-24)
- GRP-11  Ending a group MUST delete the group and its messages for everyone. (D 2026-11-24)
- GRP-12  A group MUST have a picture, set or removed by the leader or a deputy, shown only to the group's members, with a line saying who. (D 2026-11-28)
- GRP-13  Disbanding a group (also the last leader leaving, or the owner deleting an empty one) MUST close it at once in one short step (members, bans, requests, pins and links go; it leaves every list; sends to it are refused with a not-found, not an error) and MUST then delete its messages 5,000 at a time, so no send and no other request is held up. (D 2026-11-28)
- GRP-14  A group's information MUST be edited in place: rename, add people (only friends not yet inside), remove (with "do not let back"), hand over and leave MUST be dialogs over the panel. A dangerous action (remove, block, leave, delete) MUST ask first and MUST be drawn in red. (D 2026-11-29)
- GRP-15  A closed group MUST be purged in the background (messages 5,000 at a time, files after each batch's commit, the row last), at the time it is closed, at server start and every five minutes, so that a restart only delays it; a closed group MUST be off the owner's storage page and a trim MUST NOT be able to name it. (D 2026-12-02)

## MSG — Messages

- MSG-1  A message MUST be at most 4,000 characters as a person counts them (an accented letter or an emoji is one), with a hard stop at 16,000 code units. Line breaks and tabs MUST be kept, other control characters refused, the ends trimmed, and an empty message (no words, no pictures or files, no sticker) refused. (D 2026-11-24)
- MSG-2  A send MUST be idempotent by (sender, `clientId`): a retry MUST get the stored message back whatever its words now are, MUST NOT duplicate it and MUST cost no sending allowance. A `clientId` MUST NOT be reusable in another conversation. (D 2026-11-24, R5)
- MSG-3  Messages MUST be numbered per conversation in commit order, the number taken in the same transaction that stores the message; a copy that loses a race MUST leave nothing behind, counter included. (D 2026-11-24, CLAUDE.md)
- MSG-4  Sending MUST be slowed per person (a burst of 20, then 2 a second). (D 2026-11-24)
- MSG-5  History MUST be paged by sequence number (the 50 before N, at most 100), never by time. (D 2026-11-24)
- MSG-6  A person's own message MUST NOT be unread to them. The list MUST show the start of the last message (200 characters) and the unread count, newest conversation first. (D 2026-11-24)
- MSG-7  While the connection is down a message MUST wait, with a clock, and go out when it returns; messages MUST go one at a time per conversation in the order written; a message refused for good MUST fail at once with the reason without holding back the ones behind it. (R5, D 2026-11-24)
- MSG-8  A failed message MUST offer "Gửi lại" (which cannot duplicate it) or "Xóa". (R5)
- MSG-9  Messages not yet sent MUST survive a reload and MUST be cleared on sign-out. (D 2026-11-24)
- MSG-10  Only the sender MAY recall a message (no time limit; doing it twice changes nothing; it still works after an unfriend, not after leaving a group). The words MUST be erased and everyone MUST see a dashed placeholder. (R6, D 2026-11-24)
- MSG-11  Only the sender MAY edit their message (no time limit, the same checks as writing); it MUST show "đã chỉnh sửa" and everyone MUST be told live. (D 2026-11-24)
- MSG-12  An answer MUST be to a message of the same conversation that the answerer can see and that is not recalled, and MUST carry a short quote (who wrote it, its first 100 characters). A reader who joined after the quoted message, or whose quoted message was recalled, MUST see "Tin nhắn không còn hiển thị" and MUST NOT receive its words. (D 2026-11-24)
- MSG-13  A person MAY react to a message with one of six emoji, once each, change it or take it back. (D 2026-11-24)
- MSG-14  Any member MAY pin a message for everyone, at most 3 per conversation (a fourth MUST be refused), and MUST NOT be shown a pin of a message they cannot see. (D 2026-11-24)
- MSG-15  A person MAY hide a message for themself only; everyone else MUST be unaffected. (D 2026-11-24)
- MSG-16  Forwarding MUST make a new message from the forwarder with no trace of who first wrote it. (D 2026-11-24, D 2026-11-25)
- MSG-17  Search in a conversation MUST take 1 to 100 characters, return at most 30 results newest first, ignore capitals and accents, and find only what the person can see. (D 2026-11-24)
- MSG-18  On a keyboard Enter MUST send and Shift+Enter MUST add a line; on a phone Enter MUST add a line and the button send. A word still being composed MUST NOT be cut off by Enter. (D 2026-11-24)
- MSG-19  Only `http://`, `https://` and `www.` addresses MUST be made links, opened in a new tab with `noopener`; every other scheme MUST stay plain words, and the message's text MUST NOT be changed. (D 2026-11-24)
- MSG-20  Read receipts MUST be one read position per member per conversation. One switch per person MUST work both ways: hiding yours hides theirs from you. The position MUST always be kept; the switch decides only who may be shown it. "Typing…" MUST follow the same switch. A message MUST count as read only when its chat is open, the window in front and the newest message on screen. (R4, R21, D 2026-11-24, D 2026-12-09)
- MSG-21  The sender of a message MUST be shown by name; a Gom ID MUST be shown only to the person themself and to their friends. (D 2026-11-24)
- MSG-22  While a person types in a conversation, the page MUST tell the others at most every 3 seconds; the line above the message field MUST show at most three names in the order they began, then "và N người khác"; in a one-to-one chat only "đang nhập…". It MUST last 5 seconds after the last sign or until that person's message arrives, MUST keep its height so the thread does not jump, and MUST follow the read-receipts switch (both people must share). It MUST NEVER be stored. A typing signal over the pace MUST be dropped without closing the socket, and the server MUST check membership (and, one to one, friendship) on every one. (D 2026-11-28, R21)
- MSG-23  In a group, a person MAY mention a member by typing "@" where a word begins. The server MUST keep only mentions of a current member, not the sender, written in the words at the start or after a space or punctuation and not run into another word. "@all" MUST need no id, MUST be reserved as a Gom ID, and MAY be written by anyone in the group. A one-to-one chat MUST NOT have mentions. (D 2026-11-28, R23)
- MSG-24  A member who muted a conversation MUST still be told of a message that names them, unless they blocked the writer; "@all" MUST never ring through a mute. Taking the message back MUST replace that notification. Editing a message to add a mention MUST tell only the person newly named. (D 2026-11-28)
- MSG-25  A forwarded message MUST carry its mentions as plain words, so it notifies no one. (D 2026-11-28)
- MSG-26  The list MUST mark a conversation with an unread mention (also when muted), and an opened chat MUST show an arrow to the first unread mention that goes away once it is in view. (D 2026-11-28, R23)
- MSG-27  Searching a conversation MUST find a message holding every word typed, in any order, ignoring capitals and accents, from two characters (Enter searches even one), 300 ms after the last key, and an older answer MUST NEVER replace a newer one. Words found MUST be shown in bold in an excerpt. A word of one or two letters MAY read the whole conversation. (D 2026-11-26, D 2026-11-28)
- MSG-28  The search above the list MUST find friends (by name or Gom ID) first, then groups, then hidden conversations under their own heading, and MUST NOT search messages. (D 2026-11-27)
- MSG-29  A jump back to a message (a quote, a pin, a search result) MUST ask for everything from it up to what is on screen in one request, at most 2,000 messages; a quote MUST be a button that goes to the answered message, and a quote of one that cannot be seen MUST stay plain. (D 2026-11-28)
- MSG-30  A conversation's unread count MUST stop counting at 100 (the page shows "99+"). (D 2026-11-28)
- MSG-31  On a phone, dragging someone else's message right (or your own left) past 60 px MUST start a reply; a double tap with a finger MUST add a heart (replacing another reaction, never taking one back) and MUST NOT count on a link, picture, quote, button or player. (D 2026-11-28)
- MSG-32  A reaction MUST be a small badge on the bubble's bottom corner: the left corner on your own messages, the right on others'. (D 2026-11-29, D 2026-11-28)
- MSG-33  Beside each reaction a card MUST name who chose it, with their pictures (a mouse on hover, the keyboard on focus, a finger on a tap; on a phone that tap MUST NOT react). Your own row MUST offer "Nhấp để gỡ" or "Chạm để gỡ" to take your reaction back. (D 2026-12-01, D 2026-12-02)
- MSG-34  A message MUST keep one key in the thread from sending to sent, so that nothing in it (a sound's play button) is drawn again at the moment the server confirms it; a pending message whose confirmed copy is in the list MUST NOT be drawn twice. (D 2026-12-02)
- MSG-35  A trim MUST take what was sent up to and including the chosen day; the server MUST never cut later than its own now and MUST answer the preview with where it cut. (D 2026-12-04)
- MSG-36  A message MUST show one check when sent and two when delivered (any device of everyone else has received it); the read-receipts switch MUST NOT hide delivery. (D 2026-12-09)
- MSG-37  "Seen" MUST be one line under the newest message of a conversation, shown only when that message is yours (not taken back, none of yours on its way after it), you share your reading and someone has read up to it: the reader's own picture in a chat of two, the first three readers' faces and "Đã xem bởi N" in a group. (D 2026-12-09)
- MSG-38  Your own message MUST offer one "Gỡ", which then asks which of recalling it for everyone and deleting it for yourself, each saying what others will see. (D 2026-12-14)
- MSG-39  A conversation open at the bottom MUST keep its newest 300 messages: once it holds more than 400 the oldest MUST be dropped and "Tải tin cũ hơn" MUST bring them back, but never while the person reads further up. (D 2026-12-15)
- MSG-40  When the keyboard shortens the window, a chat whose newest messages were in view MUST keep them in view. (D 2026-12-09)
- MSG-41  Opening a conversation with unread messages MUST show the first unread one at the top, under a divider; with none, or when it is further back than what is loaded, the conversation MUST open at the newest. (H 2026-12-17)
- MSG-42  While the newest message is in view, a new one MUST be brought into view. (H 2026-12-17)
- MSG-43  While a person is reading further up, a new message MUST NOT move what they see; a button MUST say how many are new and go to them. (H 2026-12-17)
- MSG-44  Sending a message MUST take the conversation to the newest. (H 2026-12-17)
- MSG-45  Loading older messages MUST keep the message being read where it is. (H 2026-12-17)

## DLV — Live delivery

- DLV-1  The database MUST be the truth; live delivery is a convenience. A device that missed anything MUST get it by asking from its last known number. (CLAUDE.md, D 2026-11-24)
- DLV-2  An event MUST be acknowledged and fanned out only after the database commit. A slow or failed delivery MUST NOT fail a send. (CLAUDE.md, D 2026-11-24)
- DLV-3  Each socket MUST have one bounded queue (64 frames); a client that falls behind, or whose frame takes more than 10 seconds to leave, MUST be closed (1013) and catch up from its cursor. (CLAUDE.md, D 2026-11-24)
- DLV-4  A person MAY hold 5 sockets; the oldest MUST be closed to make room. A device told its session ended (4401) MUST go to sign-in; one displaced by another window (1008) MUST stop and say so. (D 2026-11-24)
- DLV-5  A socket MUST close at once when its session ends: sign-out, ending it in Settings, a password change, a reset or a lock. (D 2026-11-24, D 2026-11-25)
- DLV-6  A socket MUST be sent a heartbeat every 25 seconds, and the page MUST treat 60 seconds of silence as a lost connection, reconnect after 1, 2, 4 … up to 30 seconds, reload the list and catch up the open thread. (D 2026-11-24)
- DLV-7  A socket MUST allow a sync in a burst of 10 and then 2 a second; one that keeps ignoring `slow_down` MUST be closed (1013); a sync the server cannot answer MUST close with 1013. A socket MUST take only `sync` and `typing`, and a `typing` hint over the pace MUST be dropped, never queued. (architecture §5.2)
- DLV-8  A page too old MUST be closed with 4426 and reload; the server MUST re-check every five minutes that a socket's session is live; on a stop it MUST close sockets with 1012 before waiting for requests. (architecture §5.2)
- DLV-9  A message MUST be kept in the browser's outbox until the server answers and MUST be sent again with the same client id, so that a discarded tab loses nothing and a retry cannot duplicate. (architecture §5.1, D 2026-11-24)
- DLV-10  A message MUST count as read only when its conversation is open, the window in front and the newest message on screen; the server MUST then tell the reader's other devices so they drop the badge and the notification. A device MUST report what it has received, and others MUST see it as delivered, whatever the read-receipts switch says. (architecture §5.2)

## SEC — Security and privacy

- SEC-1  The session cookie MUST be `__Host-` prefixed, `HttpOnly`, `Secure`, `SameSite=Lax`. (CLAUDE.md, D 2026-11-24)
- SEC-2  Every state-changing request and the WebSocket upgrade MUST be checked for an allowed Origin. (CLAUDE.md)
- SEC-3  A GET MUST NOT change anything, except keeping the caller's own session alive. (CLAUDE.md, H 2026-12-17)
- SEC-4  Membership MUST be checked on every send and again at every delivery. (CLAUDE.md, D 2026-11-24)
- SEC-5  Pictures MUST be re-encoded on the server so that no location, camera or time data survives; anything that is not a picture, a video or sound being played MUST be served only as a download (`attachment`, `nosniff`). (D 2026-11-24, H 2026-12-17)
- SEC-6  [no test: no test run can show that nothing secret is written in the repository; review does] The repository MUST contain no secret, hostname, address or home-lab detail, and every environment-specific value MUST come from configuration. (CLAUDE.md)
- SEC-7  A message MUST NOT be built into a query as text; no NUL character MAY reach the database. (CLAUDE.md, D 2026-11-25)
- SEC-8  The page MUST NOT use an inline `style` attribute (its content security policy refuses it). (D 2026-11-24)
- SEC-9  A stranger's id alone MUST find nobody: asking for a person who is neither a friend nor shares a conversation MUST answer "not found", and so MUST asking for oneself. (D 2026-11-25)
- SEC-10  Passwords MUST be stored with PBKDF2-HMAC-SHA512 at 600,000 rounds. (D 2026-12-05)
- SEC-11  Two-step keys MUST be stored sealed (AES-256-GCM, bound to the person's id) under a key from configuration; the app MUST NOT start without that key, nor with one that does not open the keys already stored; an unsealed key MUST NOT be taken. (D 2026-12-02, D 2026-12-05)
- SEC-12  A call's offer or answer MUST describe only sound, a camera and a screen, as the call allows. A shared file MUST be read only through another app's content provider. A picture MUST be judged by its first bytes before the picture library sees it. (D 2026-12-05, H 2026-12-17)
- SEC-13  `/ws` MUST take CONNECT as well as GET (a browser speaking HTTP/2 asks that way), with the Origin check on both. (D 2026-12-04)
- SEC-14  A request the server cannot answer MUST get `{ error: "server", requestId }` and one "fail:" line carrying that number and the route; a socket sync it cannot answer MUST close with 1013. (D 2026-12-05)
- SEC-15  Limits that count what is there (pinned chats, the day's uploads, messages to the owner, the waiting list) MUST be counted under a lock, so that requests sent at once cannot pass them. A group role MUST be read again under the group's lock wherever it decides a change. (D 2026-12-05)
- SEC-16  The server MUST limit what it takes: at most 2,000 sockets and 4,000 connections, a socket past the limit answered 503 with `Retry-After`; at most 30 database connections unless configured. Uploads MUST be required (the app MUST NOT start without a path). (D 2026-11-28, D 2026-11-30, D 2026-12-05)
- SEC-17  The database MUST hold the rules the code keeps (token sizes, names not blank, a message not edited or deleted before it was sent, a pin or upload pointing only at a message of its own conversation, limits on palette, pattern and sizes). (D 2026-12-09, D 2026-12-10)
- SEC-18  A daily data check MUST count conversations that break a rule no constraint can state (a number past the conversation's counter, a direct chat without exactly two people, an open group without exactly one leader) and MUST only log a warning, never repair. (D 2026-12-10)
- SEC-19  Logs MUST NOT hold message words, names or addresses; EF statements MUST NOT be logged; the start MUST be logged as `Gom <release> (<commit>) starting`. (D 2026-11-24, D 2026-12-05, D 2026-12-15)
- SEC-20  Every API address and the live socket MUST need a signed-in person, except signing in, an invite, asking to join, a password reset and writing to the owner. (H 2026-12-17)
- SEC-21  Every address of the owner's MUST refuse a member. (H 2026-12-17)
- SEC-22  Every answer MUST carry the content policy and `nosniff` and send no referrer; a page or an API answer MUST NOT be cached, except a picture or a video, which MAY be kept by that browser alone. (H 2026-12-17)
- SEC-23  Forwarded address headers MUST be believed only from the configured number of proxies, none unless configured. (H 2026-12-17)

## UX — How every page behaves

- UX-1  After an act that takes the person to another page has succeeded (sign-in, sign-out, withdrawing a request, making a group, changing the language), the control that did it MUST NOT be usable again before the page changes. (H 2026-12-17)
- UX-2  An act MUST NOT be done twice by two taps in the same instant (a second tap on a button or a second submit of a form while the first is under way). (H 2026-12-17)
- UX-3  While a list loads, the page MUST show nothing in its place; where a panel waits, a short "Đang tải…". There MUST be no skeleton rows and no spinner. (R9)
- UX-4  An error MUST say what is wrong in words, with an icon, never by colour alone. (R10)
- UX-5  Motion MUST answer an action or keep the person oriented, take 150 to 200 ms, play once, and run only when the device has not asked for less motion. (D 2026-11-24, D 2026-11-27)
- UX-6  Words typed and not sent MUST be kept per person and conversation across a reload and MUST go with the tab, not stay on a shared device. (D 2026-11-26)
- UX-7  A page MUST NOT reload by itself when that would lose something: files picked and not sent, a message being changed, or a field with text in it. (D 2026-11-26)
- UX-8  A page that comes from before a change that it can no longer work with MUST be told to reload, with no "later", and what it was typing MUST be kept. (D 2026-11-26)
- UX-9  Every open dialog, menu, sheet or panel of a chat MUST be one entry of the history, so that Back (the browser's, the phone's, Android's) closes it first and the page behind stays. (D 2026-12-09, D 2026-12-10)
- UX-10  A dangerous act MUST ask first in the one shape: what it is, the thing, what happens, a button named for the act, the way out. The act's own button MUST be solid red; a control that only leads to it MUST be outlined red; a dangerous row in a list MUST be red in words and icon. (D 2026-12-09)
- UX-11  After a dialog closes, the focus MUST return to what opened it. (D 2026-11-30)
- UX-12  A sender's name above a group message MUST be at least 24 px to tap; no page MAY overflow sideways at 320 px wide with text at 150%. (D 2026-12-10)
- UX-13  When the server refuses an act, the page MUST keep what was typed, and the control MUST be usable again. (H 2026-12-17)
- UX-14  A switch the person turned MUST go back when the server refuses the change. (H 2026-12-17)
- UX-15  Closing a menu, card or question by Escape or a tap outside MUST send nothing. (H 2026-12-17)

## NOT — Notifications

- NOT-1  Notifications MUST be per device, switched on in Settings, and MUST NOT be on by default. The chat list MAY offer them once per device ("Bật" or "Để sau"); a refusal or "Để sau" MUST hide the offer on that device for good. (R13, D 2026-11-25)
- NOT-2  A notification MUST say who wrote and where. At the level "words" (the default for a device that registers from now on) it MUST also carry the first 100 characters of the message; for a sticker, pictures, videos or files, what kind; at "name" only who and where; at "nothing" only "Tin nhắn mới". (R13, D 2026-11-25)
- NOT-3  A new message MUST notify every member's devices except: the writer, anyone who muted the conversation, anyone who joined after it, and a disabled account. (D 2026-11-25)
- NOT-4  Notices, edits and reactions MUST send no notification. A change of a conversation's colour MUST send none. (D 2026-11-25, D 2026-11-26)
- NOT-5  A message taken back MUST replace its notification with "Tin nhắn đã được thu hồi", without sound, only on devices at "words". (D 2026-11-25)
- NOT-6  A muted conversation MUST be silent. A mute MAY last 1 hour, 4 hours, until 8:00 the next morning, or until turned back on, and MUST NOT end more than 7 days ahead. A muted conversation MUST keep its place in the list and its unread count. (D 2026-11-24, D 2026-11-25)
- NOT-7  A device MUST be registered for its own sign-in session; ending the session MUST end it; the same browser signed in again MUST move its registration, not double it. The server MUST accept only addresses at known push services. (D 2026-11-25)
- NOT-8  A browser's push MUST be encrypted for that browser. Without push keys, push MUST be off. (D 2026-11-25)
- NOT-9  Opening a conversation MUST close its notifications on that device. A tap on a notification MUST bring Gom to that conversation, and only a conversation id MUST ever be made into an address. (D 2026-11-25)
- NOT-10  A browser with no push service MUST be told in words within 20 seconds, not left waiting, and MUST NOT be offered notifications again. (D 2026-11-25)
- NOT-11  The Android app's notifications MUST come as data only through FCM: the app MUST fetch the words from the server at the person's level, so that Google never sees a name or words. (D 2026-11-26)
- NOT-12  A missed call MUST notify the person called on every device even when the conversation is muted. A declined or answered call MUST notify nobody. (D 2026-11-25, D 2026-11-26)
- NOT-13  The owner's devices MUST be told of a request to join and of a contact message, and MUST NOT be sent their words. (D 2026-11-25, D 2026-11-26)
- NOT-14  A notification job MUST be queued only after the commit, MUST go to members except the writer who are not muted, joined before the message and have a live session, and MUST NOT be retried; a full queue MUST drop the notification, never the send; a device whose push service says it is gone (404, 410) MUST be forgotten. (architecture §5.3, §7.15)
- NOT-15  A device that cannot get notifications and has none set up (blocked, unsupported, or not yet on the Home Screen) MUST say why, and show no switch. (H 2026-12-17)

## CON — Contacts

- CON-1  Contacts MUST be one page with two tabs (Bạn bè, Nhóm), a search above the list that matches a friend by name or Gom ID and a group by name, ignoring accents and capitals, and one "+" with two ways in: add a friend, make a group. A signed-out visitor MUST be sent to sign-in and back. (D 2026-11-24, D 2026-11-27)
- CON-2  Each tab MUST open with "Gần đây" (the five talked with last, newest first, by their conversation's last message; a friend never written to is not in it) and then "Tất cả" (everyone A to Z, "Đ" under D, anything else under "#" last). With five or fewer there MUST be no "Gần đây", and a search MUST show only what matches, A to Z. (D 2026-11-24, D 2026-11-27)
- CON-3  A friend MUST open on the right on a computer and as a page of its own on a phone (one entry of the history, so Back returns to the list), showing wallpaper, picture, name, ID and "Giới thiệu", with "Nhắn tin" and "Gọi", and apart from them "Xóa bạn" and "Chặn", each asking first. It MUST close when the person stops being a friend. (D 2026-11-25, D 2026-12-09) [assumed: shape taken from the page's tests, H to confirm]
- CON-4  A row's menu MUST open from its "⋯", from a right-click, or from a finger held 500 ms (by a timer or the browser's own long press, whichever comes first, and only one menu). A friend's menu MUST offer "Nhắn tin", "Tạo nhóm với", "Xóa bạn" and "Chặn"; a group's "Nhắn tin", "Thông tin nhóm", mute or unmute (until turned back on) and "Rời nhóm". (D 2026-11-27, D 2026-11-29)
- CON-5  A finger that moves more than 10 px MUST be taken as scrolling, not holding. The click that ends a hold MUST NOT close the menu it opened. A menu MUST sit beside its button on a computer (moved up to stay on the screen) and be a sheet on a phone; focus MUST go to the menu itself for a finger and to its first item for a mouse, and back to the "⋯" when it closes. (D 2026-11-27, D 2026-11-29)
- CON-6  Leaving a group from Contacts MUST ask first, under its row; a leader with others MUST be told to hand over instead, with nothing to confirm. (D 2026-11-29)
- CON-7  Adding a friend by ID MUST say what happened (a request was sent, or they are friends already) in the ID's lower case, clear the field, send nothing for an empty one, and show the person's own link with a way to copy it. Requests sent and people blocked MUST be listed folded, each with a way to withdraw or unblock. (D 2026-11-24, R1)

## MED — Pictures, files, stickers, emoji, video and sound

- MED-1  A message MAY carry up to 50 pictures and files. Each MUST be an upload of the sender's own, in this conversation, used by no other message; of two sends naming one upload, exactly one MUST win. (D 2026-11-24, D 2026-12-09)
- MED-2  A picture (JPEG, PNG or WebP, known by its first bytes, not its name) MUST be turned upright, scaled to at most 1600 px on its longer side and stored as WebP with a small version; the original MUST NOT be kept. It MUST be at most 10 MB and 60 million pixels. (D 2026-11-24)
- MED-3  Anything else MUST be a file of at most 25 MB, stored as sent, served only as a download under a cleaned name (no path, no control or direction-changing characters, 120 letters). (D 2026-11-24)
- MED-4  An upload MUST NOT be able to bring the server down: the memory a picture needs MUST be worked out from its header and reserved, and a picture too big for the whole budget MUST be refused at once. (D 2026-11-24)
- MED-5  A person MUST be slowed to a burst of 12 uploads then 1 a second, and MUST be able to upload at most 500 MB in any 24 hours as stored. (D 2026-11-24, D 2026-11-26)
- MED-6  An upload not used by a message MUST be deleted after an hour. A picture or file in a message MUST be fetchable only for what was said after the person joined and not hidden by them. (D 2026-11-24)
- MED-7  A file whose name ends in an app type (`.apk`, `.exe`, `.msi`, `.bat`, `.cmd`, `.scr`, `.lnk`, `.ps1`, `.js`, `.vbs`, `.hta`, `.docm`, `.xlsm`, `.pptm`, `.xapk`, `.apks`) MUST carry a warning for everyone in the conversation and MUST ask before saving; it MUST NOT be blocked. (D 2026-11-26)
- MED-8  A GIF or a multi-frame WebP MUST be kept exactly as sent, at most 8 MB and 1,000 frames. It MUST play in its message with a button that pauses it (anything that moves by itself for more than five seconds needs one), and MUST start paused where the device asks for less motion. (D 2026-11-26)
- MED-9  A video MUST be at most 45 MB. The page MUST make it ready on the sender's device (MP4, H.264, within 720p, planned by its length), MUST say before sending when it is too long (about 8 minutes), and MUST send the original if the device cannot convert and it fits. (D 2026-11-26)
- MED-10  A sound file (MP3, AAC, M4A, OGG, WAV, FLAC), found from its first bytes, MUST play in the message with Gom's own player; one starting MUST stop any other. (D 2026-11-27)
- MED-11  A sticker MUST be a whole message: a code from a fixed list the server knows, no words and no files. It MUST NOT be editable or copyable, and MUST be answerable, forwardable, pinnable, reactable and recallable. A sticker once offered and later withdrawn MUST still be accepted and drawn. (D 2026-11-25)
- MED-12  A message of one to three emoji and nothing else MUST be drawn large without a bubble. (D 2026-11-25)
- MED-13  A profile or group picture MUST be a JPEG, PNG or WebP, turned upright, cropped to the square the person chose (a small one of 256 px and a larger one of at most 1080 px), stored without the original's metadata; a moving GIF or WebP of at most 1 MB MUST be accepted, kept as sent, with a still square of its first frame, and MUST move in the small round ones too unless the device asks for less motion. A cover MUST be a still picture (a moving one is refused), cut to 8:3. A picture MUST be shown only to the person, their friends and people they share a conversation with. (D 2026-12-04, replaces D 2026-11-26)
- MED-14  [superseded by MED-16, D 2026-12-08] The owner alone made sticker packs, and could show a pack to chosen people only. Kept so that a test naming it fails loudly; a sticker already sent MUST still show to all. (D 2026-11-28)
- MED-15  A picture, a moving picture and a video MUST keep their place before they load (their shape known from the server's width and height) so that a chat opens at its newest message even when a picture above loads late. (D 2026-11-28)
- MED-16  Anyone MAY make sticker packs from their own pictures, without approval. Others find a pack by being sent one and choose to save it, hide it or leave it. The owner MUST see every pack and MAY remove one; the owner MUST NOT choose who gets which. A sticker whose pack was removed MUST still draw where it was sent. (D 2026-12-08, supersedes MED-14)
- MED-17  Every emoji MUST have a sticker, from one list (the emoji list) and exactly the pictures the server holds; the server MUST accept only those and a custom pack's. (D 2026-12-01)
- MED-18  Pictures MUST be made one at a time, so that many large uploads cannot kill the server; the app container MUST have enough memory for sixteen 48-megapixel pictures at once with a thousand sockets open. (D 2026-12-05)
- MED-19  Pressing a profile picture, a cover or a group's large picture, or a picture in a chat, MUST open it in Gom's viewer, with save and one zoom (− and +, the wheel, two fingers, dragging, up to four times); a zoomed chat picture MUST NOT be swiped on or closed by a press beside it. (D 2026-12-04)

## SET — Settings and look

- SET-1  Settings MUST be a menu of parts, each at its own address (`/settings/{part}`; any other address 404); each row MUST say how that part is set now. A phone MUST show the menu or one part with a way back; from 900 px wide the menu MUST sit beside the open part. (D 2026-11-26)
- SET-2  Every part MUST stay in the page, so nothing typed in one is lost when another is opened. (D 2026-11-26)
- SET-3  A member MUST NOT be able to open an owner's part; they MUST get the menu. (D 2026-11-26)
- SET-4  Each person MUST be able to choose one of five colour pairs (Ngọc, Lá, Trời, Mận, Nghệ; each a whole set of light, dark and pure-black colours) and one of twelve backgrounds, kept with their account for every device; only they see it. A stored choice that no longer exists MUST become Ngọc, or plain for a background. The device MUST set it before the first paint. (D 2026-12-09, replaces D 2026-11-25 to 27)
- SET-5  Light, dark or the system's, the pure-black switch and the depth of dark MUST be kept per device, not per account. (D 2026-11-26)
- SET-6  Every text colour on every colour pair and background, in light, dark and pure black, MUST reach a contrast of 4.5 to 1. (D 2026-11-26, D 2026-12-09)
- SET-7  Anyone in a conversation MAY change its colour and background (each may be "each person's own"); a one-to-one chat MUST need the two to still be friends; a change MUST write a notice and MUST NOT send a push. (D 2026-11-26)
- SET-8  The read-receipts switch, the people blocked (each with "unblock"), two-step sign-in, the sign-in devices and the delete-account card MUST be in Settings. (R4, R12, R19, D 2026-11-26)
- SET-9  A browser that can take calls MUST let its person choose whether it rings; unchosen, a phone's browser MUST NOT ring when the person has the Android app taking calls. (D 2026-11-27)
- SET-10  The install row MUST be shown only when the browser has offered to install Gom. (D 2026-11-24)
- SET-11  "Tải lại Gom" MUST fetch every kept file again and then reload; Settings MUST show the release number. (D 2026-11-26)
- SET-12  "Có gì mới" MUST list the releases from 1.0.0, newest first, the newest open. (R25)

## OWN — The owner

- OWN-1  The owner MUST be able to see each invite with its state (active, full, revoked, expired), how many came and who; to give a member a password-reset link; and to lock or unlock a member. (D 2026-11-24, D 2026-11-25)
- OWN-2  The storage page MUST show the free disk, the uploads folder, the database, and sizes by group and by sender; one-to-one chats MUST appear only as one combined line, so the owner never sees who talks to whom. (R15, D 2026-11-25)
- OWN-3  The owner MAY delete a group that nobody is in, after a second tap; the owner MUST NOT be able to delete a group with anyone in it or a one-to-one chat. (D 2026-11-25)
- OWN-4  Trimming pictures and files, or messages, sent before a chosen day MUST show a preview and need the word "Delete" typed exactly. It MUST be gone for good, one conversation at a time under the conversation's lock, MUST leave a placeholder or a notice naming nobody, and MUST never be fetched, forwarded or counted again. (R15, D 2026-11-25)
- OWN-5  Anyone, signed in or not, MAY write to the owner through the privacy page: 1 to 2,000 characters and an optional way to answer; at most 50 a day from everyone; a hidden field MUST catch bots (told it went, nothing kept). Messages MUST be deleted after 180 days. The owner MUST be told without the words. (D 2026-11-26)
- OWN-6  The owner MUST NOT be lockable or deletable. (D 2026-11-24, D 2026-11-25)
- OWN-7  A message trim and the disappearing-messages sweep MUST delete 5,000 messages per transaction, oldest first, so a conversation is locked only for a moment at a time. (D 2026-11-28)
- OWN-8  The owner's pages MUST be parts of Settings, each with a count under its row: invites, requests to join, members, sticker packs, contact messages, storage. Refusing a request MUST ask first, and past invite links MUST be kept (they show who came through which). (D 2026-11-28)
- OWN-9  Clearing everywhere MUST leave the announcement channel alone unless a tick (off by default) is set; the preview and the confirmation MUST follow the same tick. (D 2026-12-05)
- OWN-10  Stored files that no database row names MUST be deleted at start and daily once a day old, but MUST NOT be deleted when they are more than 20 and more than half of all files (a wrong or empty database). (D 2026-12-03)

## CAL — Calls (voice; video, screen sharing and rooms are not drafted yet)

- CAL-1  A call MUST be one to one, between friends, started from the phone button in a friend's chat header. (R16, D 2026-11-26)
- CAL-2  A call MUST ring for 45 seconds. The first device to accept MUST win and the others MUST hear "answered elsewhere". (D 2026-11-26)
- CAL-3  A person in a call MUST NOT be able to start or be put into a second one: calling someone in a call MUST end as a missed call for them; two people calling each other at once MUST leave the second with the first call's id. (D 2026-11-26)
- CAL-4  Every step of a call MUST check the two are still friends and not blocked or locked, and a call MUST end if they stop being. A call that is silent on one side for 90 seconds MUST end. (D 2026-11-26)
- CAL-5  Call offers and answers MUST stay in memory and MUST NOT be stored in the database (they hold the phones' addresses). (D 2026-11-26)
- CAL-6  A call answered but not connected after 30 seconds MUST end as "could not connect". A connection down for 2 seconds MUST be restarted by the caller only, and either side MUST give up after 60 seconds. (D 2026-11-26)
- CAL-7  A call MUST leave a line in the conversation, on the side of whoever called and worded for the reader, with the length when answered; only a missed call MUST offer "Gọi lại" and count as unread, and only for the one who missed it. (D 2026-11-26)
- CAL-8  A relay login MUST be tied to one call, last 3 hours, and be revoked when the call ends; if the relay cannot be asked, the device MUST get the direct address only. (D 2026-11-26)
- CAL-9  Only the chat page MUST take calls in a browser, and leaving it during a call MUST ask first. The microphone MUST be allowed to Gom's own pages only. (D 2026-11-26)
- CAL-10  In the Android app calls MUST be offered only when the app says it takes them, and the app MUST NOT send a call's first offer or answer with no addresses. (D 2026-11-26, D 2026-11-27)
- CAL-11  Either side of a one-to-one call MUST be able to switch their camera at any time. The video stream MUST be in the first offer, and only when every device that would ring takes video. (D 2026-12-11)
- CAL-12  A computer and the Android app MAY share their screen in a one-to-one call: one sharer at a time, held by the server; the camera stays on, the screen is a second video stream in the first offer; a computer's sound MUST be mixed into the voice; a shared screen MUST keep its resolution. (D 2026-12-13, D 2026-12-14)
- CAL-13  The screen MUST stay on in a call while there is a picture to look at or a screen being shared; a voice call MAY let it sleep. (D 2026-12-14)
- CAL-14  A call's restart MUST be offered again when its offer could not be sent or has no answer after 15 seconds. A note about something that did not work MUST go by itself after 8 seconds. (D 2026-12-14, D 2026-12-16)
- CAL-15  Calls MUST always be on; a signed-in app MUST count as reachable and be woken. (D 2026-12-05)
- CAL-16  A muted chat MUST still ring for a call. On a lock screen, at the notification level "nothing", the ringing screen MUST say "Cuộc gọi đến" without the name. (voice-calls §2 rules 7, 8)
- CAL-17  A call MUST have no time limit; a relay login MUST be renewed in the call, with an ICE restart and without hanging up, at 2 hours 50 minutes. (voice-calls §2 rules 3, 22; §2b rule 9)
- CAL-18  Call steps MUST be rate-limited; the protocol MUST carry a version and the server MUST accept the current and the previous one. (voice-calls §2 rules 18, 19)
- CAL-19  A relay login MUST be tagged with an opaque keyed hash of the person's id, never a name or a Gom ID. (voice-calls §2 rule 23)
- CAL-20  A block, an unfriending, an account deletion, a sign-out or a revoked session MUST end a call in progress; account deletion and the owner's trim MUST remove call records. Stored about a call: who, when, how long, how it ended; never sound or quality figures. (voice-calls §2 rules 13, 16)
- CAL-21  A call's wake-up push MUST carry only a call id, MUST expire with the ringing (about 45 seconds), and a cancel push MUST stop a ringing phone. A message push to the app MUST carry only ids; the app MUST fetch the words itself; a device that registers for push through the app MUST stop its web push so nothing arrives twice. (voice-calls §2 rules 26, 43, 44)
- CAL-22  The screen MUST be sent at up to 2.5 Mbit/s and the sharer's camera MUST drop to 0.5 Mbit/s meanwhile; sharp text comes first; the sound is sent at up to 96 kbit/s and muting the microphone MUST leave it playing. A second sharer MUST be refused and told who is sharing. (voice-calls §2e rules 2, 6, 8)
- CAL-23  The Android app's screen share MUST: ask first before Android 15 ("Thông báo hiện trên màn hình cũng được chia sẻ"); stay on the call screen; show no floating window while sharing; have a notification of its own with "Dừng chia sẻ"; stop from the button, that notification, Android's status chip, a locked screen or the end of the call, each telling the server; send only what Android lets another app capture and never a call's voice. (voice-calls §2f)
- CAL-24  While the other side shares and the call is minimised, the bar (browser) or the call's notification (app) MUST say so and let the person open the call. A phone held sideways MUST show a shared screen at full height with a panel of buttons on the right. (voice-calls §2f)
- CAL-25  A call's microphone refused MUST show "Gom cần micro để gọi" with how to allow it, and the call MUST NOT start (a ringing one is declined). (voice-calls §2b rule 10)
- CAL-26  On a computer, a shared screen MUST take the call box, 16:9 kept, with the name and buttons fading after 3 seconds without the pointer or a key. (voice-calls §2g)

## PLT — Web, app and desktop

- PLT-1  Gom MUST work in Chrome and the Android WebView 123, Firefox 125 and Safari 17.5 or later and MUST NOT promise older ones: an older browser gets no notice and no fallback. (D 2026-11-29)
- PLT-2  The web MUST always be the newest release; the Android app MAY be a release or two behind. Settings in the app MUST show both numbers. (D 2026-11-28)
- PLT-3  Chats, Contacts and Settings MUST be one page, so that changing place never reloads; the address MUST still move so that reload, links and Back work. (D 2026-12-09)
- PLT-4  The service worker MUST show a "no connection" page and keep only scripts, styles, fonts and icons; it MUST NOT touch `/api` or the socket and MUST NOT store a page. It MUST take 502, 503, 504 and 530 as the server being away, and MUST leave a prefetch to the browser. (D 2026-11-24, D 2026-12-16, D 2026-12-17)
- PLT-5  When the connection is gone, one bar across the whole window MUST say so with "Thử lại"; the "no connection" page MUST tell no network from the server not answering, and MUST try again by itself after 1, 5, 15, then every 60 seconds. This MUST be the same in the web page, the Android app and the Linux app. (D 2026-12-16)
- PLT-6  A new deployed version MUST be announced and never applied silently where it would lose what is typed; a page below the minimum version MUST be told to reload. The server MUST close sockets with 1012 when it stops, so pages reconnect at once. (D 2026-11-25, D 2026-11-26, D 2026-12-16)
- PLT-7  The Android app MUST load only Gom's own https origin inside and open everything else in the browser; its bridge MUST be bound to Gom's origin and the top frame. It MUST ignore errors of a prefetch. (D 2026-11-26, D 2026-12-17)
- PLT-8  Invite links MUST open in the Android app by https App Links, with the fingerprints from settings and none in the repository. (D 2026-12-17)
- PLT-9  The Android app's notifications MUST stack per conversation, with an inline Reply and "Đánh dấu đã đọc" (up to the newest shown message, never everything), without opening the app; the app MUST report a message delivered as soon as its notification is up. (D 2026-12-09)
- PLT-10  The Android app MAY list itself for sharing words, pictures, video, voice and files; a share MUST land in the message field and tray and MUST NOT be sent for the person; a share MUST be deleted when done, when replaced, and after 15 minutes. (D 2026-12-02)
- PLT-11  The Linux app MUST be Gom's pages in a window of its own, loading only the server's origin (taken as https, reduced to its origin, refused with a user name in it); other links MUST go to the system. Camera, microphone, screen, notifications, copying and full screen MUST be answered yes only to the server's own pages. (D 2026-12-15)
- PLT-12  A desktop notification MUST be for a message that is new here, from someone else, not being read and not muted; its body MUST be escaped and stripped of control and text-reordering marks. What it says and what closing the window does MUST be the person's choice on that computer, in Settings. (D 2026-12-15)
- PLT-13  The Linux app MUST NOT send anything by itself: its log MUST NOT hold message words, names or addresses, and "Report a problem" MUST only open its folder and the issue page. (D 2026-12-16)
- PLT-14  The Linux app MUST be got from the GitHub release (deb, rpm) or from the signed apt, dnf and pacman repository, and Settings MUST say when the app is older than the server's release. (D 2026-12-17, D 2026-12-16)
- PLT-15  Release numbers MUST be semantic and one for the whole repository; a major MUST be for what people or operations must act on (a complete redesign of the look is one); every release MUST go to Google Play. (D 2026-11-26, D 2026-12-07, H 2026-12-17)
- PLT-16  Gom MUST be licensed under the AGPL, version 3 or later. (D 2026-12-02)
- PLT-17  The Android app MUST show its own screen when Gom cannot be reached, with two cases (no network, or a network with no answer), try again by itself after 1, 5, 15 and then every 60 seconds, at once when a network returns, never in the background. Back MUST go to the page before inside the web view, and the page's own overlays take it first. (android.md; D 2026-12-10)
- PLT-18  An Android release MUST be signed with the upload key from the build machine's properties, never in the repository; uploads MUST go only to Play's testing tracks, never production; and after the shrink rules or WebRTC change, a call on a shrunk build MUST be tried. (android.md; D 2026-12-10)
- PLT-19  The Linux app MUST hide to the tray or quit on closing as the person chose (asking once), start at login only when chosen (off by default), and never replace or remove an autostart file Gom did not write. Its window MUST be sandboxed, with no Node. (desktop.md; D 2026-12-15)
- PLT-20  The Linux app MUST load the page again after 1, 5, 15 and then 60 seconds when the page's process dies, and show its own page when the server cannot be reached or answers 502, 503, 504 or 530, with a Try again button and "Change server…". (desktop.md; D 2026-12-16)
- PLT-21  A window of the Linux app closed to the tray MUST keep the page's timers at full speed, so messages still arrive and a reconnect after waking is not delayed. (desktop.md; D 2026-12-16)
- PLT-22  The Linux app MUST ring a call that arrives while the window is not in front, with a notification that stays until answered, declined or over, with Answer and Decline; its tray MUST offer Mute and Hang up in a call, and a key bound to `gom-desktop --toggle-mute` MUST mute. Screen sharing MUST be chosen in its own picker on X11 and the system's dialog on Wayland. (desktop.md)
- PLT-23  Every Linux package MUST install and start in a clean Debian 13, Ubuntu 24.04 and 26.04, Fedora 44 and 45, and removing it MUST leave nothing; the package source MUST be signed, hold the newest three releases, and turn down a tampered, an unsigned or a wrongly keyed copy. (desktop.md; D 2026-12-16)

## OPS — Running Gom

- OPS-1  Gom MUST ship as one image built from the Dockerfile, tagged with the commit and never `latest`, with base images pinned by tag and digest. (D 2026-11-24)
- OPS-2  Backups MUST cover the database and the uploads together and MUST be restore-tested by a script; backups MUST be encrypted, every copy, where it rests (H, 2026-12-17: D 2026-12-03 records that some copies are not yet; that is a gap against this line, not an exception). Backups run outside this repository, which does not check them. (D 2026-11-24, D 2026-12-03)
- OPS-3  The app MUST NOT start with a wiring mistake (services are validated at start in every environment), without an uploads path, or without the key that opens the stored two-step keys. (D 2026-12-05)
- OPS-4  Metrics MUST be off unless a port is set, then served at `/metrics` on that port alone. (D 2026-12-05)
- OPS-5  A migration baseline MUST be run once by hand before the squashed release is deployed. (D 2026-12-10)
- OPS-6  CodeQL MUST run; Dependabot MUST open one pull request a week per package system and nothing MUST merge by itself. (D 2026-11-24, D 2026-11-30)
- OPS-7  The privacy page MUST say what depends on the server only from its configuration (the proxy, how long backups keep deleted data). (D 2026-12-03)
- OPS-8  Upgrading MUST keep every person, conversation and message. (H 2026-12-17)

## THR — Planned, not built

These are decided but not built; no test is expected until they are, and the check ignores a `[planned]` line.

- THR-1  [planned] Threads MUST run beside a group's main chat. (D 2026-12-16)
- THR-2  [planned] A group MUST be able to have any number of audio rooms. (D 2026-12-16)
- THR-3  [planned] An audio room MUST hold at most 6 people while it is peer to peer. (D 2026-12-17)
- THR-4  [planned] Big rooms (up to 12) MUST go through a self-hosted media server over IPv6 only; small rooms MUST stay peer to peer. (D 2026-12-17)
- E2E-1  [planned] Encryption MUST be opt-in per chat and never turned off; history on a new device MUST come through a recovery key the server never sees. (D 2026-12-05, docs/encryption.md)
- E2E-2  [planned] An encrypted chat MUST be encrypted on the device with keys the server never holds; the server MUST NOT be able to add a person or a device to an encrypted chat by itself. (encryption.md §3, §4)
- E2E-3  [planned] One-to-one: one asks and the other accepts; a group: the leader turns it on and everyone is told; it MUST NOT be turned off. Earlier messages MUST stay as they were with a line marking the start. (encryption.md §7)
- E2E-4  [planned] A notification for an encrypted message MUST say "New message" with no words; search, previews and push words MUST skip encrypted messages. (encryption.md §7, §8)
- E2E-5  [planned] A decrypted file MUST be shown only as a picture, video or sound of a fixed list, and anything else MUST be saved as a plain download, never opened as a page. A decrypted message MUST be read by a strict reader that drops what it does not know. (encryption.md §7)
- E2E-6  [planned] Every message MUST be signed over its chat, sender, client id, kind, key number, revision and ciphertext. A removed device MUST end its session, and the next message MUST use a new key without it. (encryption.md §3, §6)
- E2E-7  [planned] The suite MUST be recorded with each encrypted chat, the library MUST be pinned to one exact version, and an update MUST run the tests first, including one that loads group state saved by the previous version. (encryption.md §10)
- THR-5  [planned] One-to-one chats and the announcement channel MUST have no threads. Every group member MUST be able to read and write in every thread; a thread follows its group's settings. (threads-and-rooms Threads 1, 5)
- THR-6  [planned] A thread's notifications MUST go only to people who wrote in it or are mentioned; a group's mute MUST cover its threads. A thread ends when its starter, the leader or a deputy closes it: read-only, can be reopened, never by itself. (threads-and-rooms Settled)
- THR-7  [planned] Any member MAY make an audio room; its maker, the leader or a deputy MAY rename or delete it, only while it is empty. A person MUST be in one room at a time, and a second device takes over. (threads-and-rooms Rooms 1, 2, 6)
- THR-8  [planned] A person alone in a room for 10 minutes MUST be taken out; a person removed from the group MUST be dropped at once; a leader MUST NOT be able to mute or remove others. (threads-and-rooms Rooms 6)
- THR-9  [planned] A one-to-one call to someone in a room MUST get "busy" and a missed call. A blocked pair in a room MUST hear each other only through the relay, and the person who blocked MUST be warned. (threads-and-rooms Settled, Rooms 8)

## Still to cross-check

The decision log, the product rules, `CLAUDE.md` and these documents are read against this file: `docs/voice-calls.md`, `docs/encryption.md`, `docs/threads-and-rooms.md`, `docs/android.md`, `docs/desktop.md`, `docs/operations.md` and `docs/architecture.md`. Not yet: the tests' own names (about 2,600), which hold behaviour nobody wrote down. Tagging each test with an ID (the next step) is how that gets done: a test that fits no line shows a missing requirement.
