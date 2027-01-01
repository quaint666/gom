# API reference

Everything a client does goes through JSON over HTTPS under `/api`, plus one WebSocket at `/ws`. The pages, the Android app
and the Linux app use the same addresses. The list below was taken from the running application's endpoint table (4.1.0).

There is no published or versioned public API: the only clients are Gom's own, and compatibility is handled as described
under [Versions](#versions).

## Conventions

**Authentication.** A session cookie, `__Host-gom` (`HttpOnly`, `Secure`, `SameSite=Lax`). Only its SHA-256 is stored.
The expiry slides with use.

**Who may call.** The "Who" column:

- **anyone**: no session needed;
- **signed in**: any session, including a request to join that is still waiting;
- **member** (the default): an approved account. A waiting one gets `403 pending_approval`;
- **owner**: the owner, with two-step sign-in on (else `403 two_step_required`).

**Origin check.** Every request that is not `GET`, `HEAD` or `OPTIONS`, and every WebSocket upgrade, must carry an `Origin`
that is in `Auth:AllowedOrigins`, else `403 bad_origin`. No `GET` changes state.

**Not found instead of forbidden.** A conversation, call or room you are not part of answers `404`, the same as one that
does not exist.

**Errors.** `{ "error": "<code>" }` with a `4xx` or `5xx`. The pages hold one sentence per code (`Scripts/api.ts`,
`Scripts/strings/`). An unexpected fault answers `500 {"error":"server","requestId":…}`, and the log line has the same id.

**Retrying.** Operations that a lost answer would repeat are idempotent: sends and calls by a client-chosen id, taking back,
pinning, reacting, hiding and reading by nature.

**Rate limits.** Sends, uploads and calls are limited by token buckets; a refusal is `429` with `Retry-After`. On the
socket, too many catch-ups answer `slow_down` and extra typing frames are dropped. Sign-in has its own two-level limit (`Auth/SignInAttempts.cs`). The numbers are settings
(`docs/configuration.md`) and are not repeated here.

**Caching.** `/api` answers are `no-store`, except pictures, which are served by an id that changes with the content and may
be kept.

## Versions

| Header or query | Sent by | Effect when too old |
|---|---|---|
| `Gom-Page-Version`, `?page=` | pages | `409 update_required`; the socket closes with 4426. The page reloads. |
| `Gom-App-Version`, `?app=` | Android app | `409 app_update_required` (`AppReleases.LowestServed`). |
| `Gom-Linux-Version` | Linux app | the same, with its own minimum. |

`GET /api/client` and `DELETE /api/session` answer even a refused app. Because clients are updated at different times, a
change a released app cannot work with keeps the old way for a release (`docs/releases.md`); `tests/contract/` checks what
each released app sends and reads.

## Addresses

### Session and account

| Method and path | Who | What it does |
|---|---|---|
| `POST /api/session` | anyone | Sign in: `gomId`, `password`, `code` when two-step is on. |
| `DELETE /api/session` | signed in | Sign out this device. |
| `GET /api/sessions` | member | Signed-in devices. |
| `DELETE /api/sessions/{id}` | member | End one; another device than this one takes the password. |
| `POST /api/sessions/end-others` | member | End all others (takes the password). |
| `GET /api/me` | signed in | Who is signed in, their standing and preferences. |
| `PATCH /api/me` | member | Change the display name. |
| `DELETE /api/me` | member | Delete the account (`gomId` and password as confirmation). |
| `PUT /api/me/password` | member | Change the password; other sessions end. |
| `PUT /api/me/about`, `/language`, `/palette`, `/pattern` | member | Profile text and appearance. |
| `PUT`, `DELETE /api/me/avatar`, `/cover` | member | Profile and cover pictures (the body is the image). |
| `POST /api/me/terms` | signed in | Accept the terms of the given version. |
| `PATCH /api/me/receipts` | member | Read receipts on or off, both directions. |
| `POST /api/me/sign-in/reopen` | member | Let new devices try again after too many wrong passwords. |
| `GET /api/me/two-step/new` | member | A fresh authenticator key (nothing is stored yet). |
| `PUT /api/me/two-step`, `POST …/off`, `POST …/backup-code` | member | Turn two-step on or off, make a backup code. |
| `GET /api/me/notices` | member | Cards about the account. |
| `POST /api/me/notices/{id}/ok`, `/not-me` | member | Dismiss one, or end the new session it reports (takes the password). |

### Joining

| Method and path | Who | What it does |
|---|---|---|
| `GET`, `POST /api/join` | anyone | Look at an invite, or join with it. The secret is in the `Gom-Link` header. |
| `GET`, `POST /api/reset` | anyone | The same for a password-reset link. |
| `GET`, `POST /api/sign-up` | anyone | Whether asking to join is open; ask. |
| `DELETE /api/sign-up` | signed in | Withdraw one's own request. |

An invite or reset secret travels after `#` in the link, so no server or proxy logs it; the page sends it in a header.

### People and friends

| Method and path | What it does (all members) |
|---|---|
| `GET /api/friends` | Friends and requests both ways. |
| `POST /api/friends/requests` | Ask by exact Gom ID. People are never searchable. New requests are limited per person, here and from a group: `429 too_many_friend_requests`. |
| `POST /api/friends/requests/{gomId}/accept`, `DELETE …/{gomId}` | Accept; decline or withdraw. |
| `DELETE /api/friends/{gomId}` | Unfriend. |
| `GET /api/blocks`, `POST`, `DELETE /api/blocks/{gomId}`, `/api/blocks/by-id/{userId}` | Blocking. |
| `GET /api/people/{userId}` | Someone's card, if you may know who they are; else 404. |

### Conversations

| Method and path | What it does |
|---|---|
| `GET /api/conversations` | The list, with each chat's last message and unread count. |
| `POST /api/conversations/direct` | Open the one chat with a friend. |
| `POST /api/conversations/group` | Make a group from friends. |
| `PATCH`, `DELETE /api/conversations/{id}` | Rename; disband (leader). |
| `GET`, `POST /api/conversations/{id}/members` | List; add a friend. |
| `DELETE …/members/me`, `…/members/{userId}?ban=true` | Leave; remove, optionally so they cannot be added back. |
| `PUT …/members/{userId}/role`, `POST …/leader` | Name a deputy; hand over leadership. |
| `POST …/members/{userId}/friend-request` | Ask a fellow member to be friends. |
| `GET …/requests?mine=`, `POST …/requests/{userId}/approve`, `DELETE …/{userId}` | Join approval; `mine=true` lists what you asked for. |
| `GET …/bans`, `DELETE …/bans/{userId}` | Who may not return. |
| `PUT …/settings`, `…/look`, `…/disappear`, `…/avatar` | Group and shared settings. |
| `PUT …/mute`, `…/pinned`, `…/hidden`, `…/unread`, `…/my-look`, `…/words-hidden`, `POST …/clear` | Yours alone. |
| `PUT /api/conversations/pins` | Order your pinned chats. |
| `GET`, `POST …/threads`, `PUT …/closed` | Threads of a group. |
| `GET`, `POST …/rooms` | Audio rooms of a group. |

### Messages

All under `/api/conversations/{id}`, members of that conversation only.

| Method and path | What it does |
|---|---|
| `POST …/messages` | Send: `clientId`, and `body` or `sticker` or `attachments`, or `sealed` for an encrypted chat. |
| `GET …/messages?before=&limit=&to=` | History, paged by `seq`. |
| `GET …/search` | Messages holding every word, ignoring case and accents (unencrypted chats; encrypted ones are searched on the device). |
| `PATCH …/messages/{messageId}` | Edit your own; an encrypted edit carries the next revision number. |
| `DELETE …/messages/{messageId}` | Take back your own. |
| `POST …/messages/{messageId}/remove` | A leader or the owner removes another's. |
| `PUT …/messages/{messageId}/hidden` | Delete for yourself. |
| `PUT`, `DELETE …/reaction`, `…/pin` | React; pin. |
| `GET …/pins`, `…/reads` | Pinned messages; how far others have read. |
| `POST …/read`, `…/delivered` | Move your read or delivered position. |

Two codes matter for an encrypted chat: `chat_encrypted` (readable content refused) and `keys_stale` (sealed under a key
number that is no longer current; fetch the steps and send again).

### Files and stickers

| Method and path | What it does |
|---|---|
| `POST /api/conversations/{id}/attachments?name=…` (encrypted: `?sealed=true&kind=…`) | Upload; the body is the bytes. |
| `POST /api/conversations/{id}/attachments/copy` | Forward: a new, independent copy. |
| `PUT /api/attachments/{id}/poster` | A video's still picture, made by the sender. |
| `GET /api/attachments/{id}?play=`, `/thumb` | Fetch, if you may see its message; ranges are served. |
| `GET /api/conversations/{id}/media` | The pictures or files of a chat. |
| `GET /api/avatars/{id}`, `/large`, `/api/covers/{id}` | Pictures of people and groups. `?moving` and `?still` choose how a moving one is answered. |
| `GET`, `POST /api/sticker-packs`, `PUT`, `DELETE …/{id}` | Your packs. |
| `POST …/{id}/stickers`, `DELETE /api/stickers/{id}` | Add and remove stickers. |
| `GET /api/stickers/{id}`, `/pack` | A sticker's picture, and its pack. |
| `PUT`, `DELETE /api/sticker-packs/{id}/saved`, `/hidden` | Save someone's pack; hide a standard one. |

### Calls, rooms, notifications

| Method and path | What it does |
|---|---|
| `POST /api/calls/relay` | TURN or STUN servers for one device, before it makes its offer. |
| `POST /api/calls` | Start: conversation, client id, SDP offer. |
| `GET /api/calls/{id}`, `POST …/accept`, `/decline`, `/hangup` | The call's steps. The first device to accept wins. |
| `POST …/sdp`, `/alive`, `/camera`, `/screen` | Renegotiate, keep alive, camera and screen state. |
| `PATCH`, `DELETE /api/rooms/{id}` | Rename, delete an empty room. |
| `POST /api/rooms/{id}/join`, `/leave`, `/alive`, `/signal`, `/relay`, `/muted`, `/screen` | In a room. |
| `GET`, `PUT`, `DELETE /api/push` | This browser's Web Push subscription. |
| `PUT`, `DELETE /api/push/fcm` | This Android app's registration. |
| `GET /api/push/notice` | The words for a notification; the push itself carries only ids. |

### Encryption (only where `Encryption:Enabled`)

| Method and path | What it does |
|---|---|
| `GET`, `PUT /api/keys` | What the server holds for you and how this device stands; first setup. |
| `PUT /api/keys/devices/{id}` | Join this browser's device to the session. |
| `PUT /api/keys/backup` | A new recovery key. |
| `POST /api/keys/reset`, `/replace` | Start over; replace after a lost device, in one step. |
| `GET`, `POST /api/keys/content`, `GET …/{conversation}` | Chat keys in your backup. |
| `PUT /api/keys/package` | This device's MLS key package. |
| `GET /api/keys/chats/{id}`, `PUT …/steps/{number}` | A chat's MLS steps, exactly one per number. |
| `GET /api/keys/chats/{id}/former` | Public keys of past members, to check old signatures. |
| `PUT /api/keys/encryption`, `GET /api/keys/handover`, `…/{id}`, `POST …/{id}` | Passing earlier keys to a member who set up late. |
| `GET /api/keys/pins`, `PUT …/{about}` | What your devices remember about others' keys. |
| `POST /api/keys/link` | Open a two-minute linking request. |
| `GET`, `PUT /api/keys/link/{id}`, `GET …/device` | The new device takes, the old one answers. |
| `PUT`, `GET /api/keys/link/{id}/ask` | When a computer shows the code: the phone asks, the computer reads who. |

### Owner

| Method and path | What it does |
|---|---|
| `GET`, `POST /api/invites`, `DELETE …/{id}` | Invite links. |
| `GET /api/users`, `POST …/{gomId}/reset-link`, `/disable`, `/enable` | Members. |
| `GET /api/join-requests`, `POST …/{gomId}/approve`, `/refuse`, `DELETE …/{gomId}`, `PUT /api/sign-up-open` | Requests to join. |
| `GET /api/owner/storage`, `POST /api/owner/trim/files`, `/messages` (and `/preview`), `DELETE /api/owner/groups/{id}` | Storage. |
| `GET /api/owner/reports`, `DELETE …/{id}`, `…/{id}/message` | Reports. |
| `GET /api/owner/sticker-packs`, `DELETE …/{id}`, `PUT …/{id}/standard` | Stickers. |
| `GET /api/contact`, `DELETE …/{id}` | Messages from the privacy page. |

`POST /api/contact` (anyone) sends one; `POST /api/reports` (member) reports a message, person or group.

### For clients without a page, and monitoring

`GET /api/client` (release, minimum app versions, limits, terms words) and `GET /api/pages/{vi|en}` (help and legal pages)
are for anyone. `GET /healthz` answers 200 only when the database does. `/.well-known/assetlinks.json` names the Android app.

## Rules by area

What the server decides, with the codes a client has to handle.

**Sign-in.** `401 invalid_credentials` (also for a locked account or a Gom ID that does not exist), `401 code_required`,
`401 invalid_code`, `429 too_many_attempts`, `403 sign_in_closed`. Signing in on a browser that held a session ends the old
one.

**Changing how you sign in** (password, two-step, key replacement) ends every other session in the same transaction, gives
this one a new token and tells the person.

**Friends.** Asking someone who has already asked you makes you friends and answers `{"status":"friends"}`. Asking someone who
blocked you looks like any other request to you; they are not told. Blocking removes the friendship.

**Groups.** A plain member adding a friend to a group with approval gets `202 {"status":"pending"}`. A leader removes anyone;
a deputy only plain members. A leader with others in the group must hand over before leaving (`409
leader_must_hand_over`); a leader alone leaving closes the group. Codes: `banned`, `group_full`, `already_member`,
`already_requested`, `not_friends`.

**Settings that leave a line in the chat** (rename, picture, shared look, disappearing time) write it under the conversation
lock, in order with messages. Only a leader or deputy sets the disappearing time of a group; the choices are fixed
(`Chat/Disappearing.cs`). A thread has none of these: `not_on_a_thread`.

**Messages.** A send or edit: `thread_closed`, `not_friends`, `too_many_messages`, `invalid_reply`, `invalid_attachment`,
`chat_encrypted`, `keys_stale`; an encrypted edit also `revision_taken`. Taking back keeps the row, empties it and adds a
`deleted` event. History returns 50 by default and at most 100; `to=` with `before=` widens the page back to a message, up
to 2,000 messages. Search returns at most 30, newest first. A read or delivered position only moves forward and never past
the newest message.

**Uploads.** Picture, video or file is decided from the bytes, not the name or the claimed type. `413 too_large`,
`video_too_large`, `animated_too_large`; `422 invalid_image`, `image_dimensions`, `location_stays`; `429
daily_upload_limit`; `503 busy`. An upload belongs to its uploader until a message takes it.

**Profile, group and cover pictures.** The body is the picture; `?x=&y=&size=` (all three, each 0 to 1) picks the part kept,
else the middle. A profile picture may move; a cover may not (`422 animated_cover`). `413 picture_too_large`,
`animated_avatar_too_large`; `400 invalid_crop`. A group's is set by its leader or a deputy.

**Stickers.** A custom sticker's code is `c-` and its id. Knowing the id is enough to send it, see its pack and save it.
`400 too_many_packs`, `pack_full`; `413 sticker_too_large`. Taking a sticker or a pack away keeps sent ones drawing;
only the owner's removal stops the pictures being served.

**Joining.** `403 sign_up_closed`, `sign_up_full`; `409 id_taken`; `400 terms_required`; `409 update_required` when the
terms accepted are not the version in force. The contact form answers `429 contact_full` when the day's limit for everyone
is used up.

**Reports.** `429 report_limit`. A report of an encrypted message carries `messageKey`, which opens that message only.

**Calls.** The start is idempotent by `clientId`. A person already in a call gets a `busy` outcome, recorded as a missed
call; two people calling each other at once get `409 call_waiting` with the other call's id. The first accept wins (`409
call_answered`). Codes: `cannot_take_calls`, `invalid_sdp`, `unsupported_version`, `in_call`, `not_in_call`, `call_ended`,
`screen_taken`. An SDP may describe one audio and at most two video streams, and video only if every device of the other
person can show it.

**Rooms.** `room_full`, `room_not_empty` (rename or delete while people are in), `not_in_room`, `screen_taken`. Between two
people where either blocked the other, only relay addresses are passed on. A room is left automatically after silence, after
being alone for a while, or on losing the right to be there.

**Keys.** Writes that lose a race answer `keys_exist`, `keys_changed`, `backup_changed`, `step_taken`, `keys_behind` or
`device_removed`; `no_keys` means this session has no device. Bodies with unknown fields are refused, so nothing secret can
arrive unnoticed. A repeated identical request is taken as done.

## The socket

`GET /ws?page=…&calls=1|2|3` (`CONNECT` over HTTP/2). The server pushes; sending a message is always `POST`. Every frame is
JSON with a type `t`, and a conversation's frames have `c`.

**Client to server:** `{"t":"sync","c":…,"after":seq}` (what did I miss) and `{"t":"typing","c":…}`.

**Server to client:**

| `t` | Meaning |
|---|---|
| `ready` | Connected; `v` is the pages' version. |
| `event` | One step of a conversation: `created`, `updated`, `deleted`, with its `seq` and the message. |
| `events` | A page of the answer to `sync`, with `hasMore`. |
| `read`, `delivered`, `readMine` | Read and delivery positions. |
| `typing`, `pins`, `hidden`, `cleared`, `keys` | State that changed. |
| `conversations`, `friends`, `notices`, `owner`, `rooms` | "Ask again": no content, only what to re-fetch. |
| `call`, `room`, `roomOver` | Call and room signalling. |
| `error` | For example `slow_down`, `bad_request`. |
| `hb` | Heartbeat. A client that hears nothing for a minute reconnects. |

**Delivery is best effort.** A client remembers the last `seq` of each conversation and `sync`s after every connect; a
duplicate or late event is ignored by its number.

**Close codes:** 1012 server restarting (reconnect), 1013 too slow or server trouble (reconnect), 1008 replaced or too many
bad frames, 4401 session ended (go to sign-in), 4426 too old (reload or update).
