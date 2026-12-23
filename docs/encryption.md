# End-to-end encryption and QR sign-in: the design

Written 2026-12-05, before any code; section 10 added 2026-12-06 after the prototype. **Built so far: the keys and the recovery screens (§3, §6), behind the setting; no message is encrypted.** On 2026-12-06 H held
phases 3 to 8 for one encryption session and one release after it; 2.0.0 is what was already on `main` (it has no encryption and no QR; H chose that number the same day). The
QR scan was deferred to that session (section 5). On 2026-12-18 H changed the design: every chat is encrypted, with no switch. On 2026-12-23: threads use their group's keys, the work is merged behind a
server setting, the Linux app carries its own pages too, and the review is our own. Claims are **[verified]** (seen in real output that day), **[inferred]**
(reasoned, not tried) or **[open]** (waits for the prototype or a later design). H agreed the design on 2026-12-05.

## 1. Why

Family and friends should be safe if the server is stolen or copied, or Cloudflare is compromised. Every one-to-one chat and group
is encrypted, with no switch (H, 2026-12-18), as in Signal: nobody is left unprotected for not having turned it on. It must not make
a new phone a chore.

| Threat | Protected | Not protected |
|---|---|---|
| Server stolen, database copied | what is said in chats from the change on | who, when, where, sizes, names, earlier messages, the announcement channel |
| Server or Cloudflare taken over, Android and Linux apps | the same, because the apps carry their own pages (phase 7) | passwords and sessions pass through Cloudflare |
| Cloudflare compromised, browser | nothing reliable: it could change the page's code | said plainly in the app |

Not goals: hiding who talks to whom; protecting an unlocked or infected device; encrypting the announcement channel.

## 2. Approaches

| | How | For | Against |
|---|---|---|---|
| **A (chosen)** | MLS (RFC 9420) agrees keys; each of its steps gives a content key, which is kept | a standard with studied membership rules; we invent little | a young library; keeping keys gives up forward secrecy for stored history |
| B | one key per chat, sealed to each person with plain Web Crypto | much smaller, no library | our own protocol, where others have failed |
| C | MLS alone, no kept keys | strongest | a new device sees no history, which was ruled out |

## 3. Keys

| Key | Where it lives | What it does |
|---|---|---|
| Account key (signing) | every linked device; in the backup | says "this device is mine"; its public half is what friends compare |
| Device key (signing) | one device | signs that device's messages; carries the account key's certificate |
| Content key, one per chat per step | members' devices; in each member's backup | encrypts content (AES-256-GCM) |
| Backup key (random) | linked devices; on the server only wrapped | encrypts the account key and every content key |
| Recovery key (64 characters, 320 bits) | the person | unwraps the backup key; never sent to the server |

- A content key is derived from the MLS step (its exporter). Any change of members or devices makes a new step, so a new key.
- A new person gets keys only from the step that added them. A person's own new device gets all of their keys.
- A thread has no keys of its own: its messages use its group's content key, since its members are always the group's. The signature
  names the thread, so a message cannot be moved between a thread and its group.
- Every message is signed over: chat, sender, client id, kind, key number, revision (for edits) and the ciphertext.

## 4. Who may be added

- The server orders MLS steps: exactly one is accepted for each step number. A message under an old key is refused.
- A new **device** of a member is accepted when its certificate chains to the account key already known for that person.
- A new **person** is added only by a member's device, after that member's own action, and every member sees a notice. An invite or a
  join approval cannot put someone into an encrypted group: they are added after they have set up.
- The server alone can add neither. The first account key seen for a person is trusted; a later change puts a notice in every
  shared chat. The safety number (digits and a QR code, compared in person) checks the first one.

## 5. QR sign-in

In the first encryption release (H, 2026-12-18): it is how a new device gets its keys with nothing to type. A typed 8-character code,
once preferred to save work, is dropped: a QR code carries the new device's whole key, while a short code does not, so a tampered
server could slip in its own **[inferred]**. Estimated at about 600 lines of server and page code with about as many of tests, a second
Android change (the camera permission in the app's web view) and a new dependency (`qr`).

1. The signed-out page makes a one-time key pair and asks the server for a request: single use, 2 minutes, claimable only by that page.
2. It shows a QR code holding the request's id and the public key. The key is **only** in the code, never sent to the server, so the
   server cannot answer in the phone's place. The code is not a web address.
3. A signed-in device scans it from Settings › Devices, sees the new device's label and a plain warning, and types the password.
4. The server makes a session for the new page. If encryption is set up, the phone sends the account key and backup key sealed to the
   scanned key.
5. The new device certifies its own device key, reads the backup, and joins each encrypted chat itself (MLS external join **[open:
   both libraries]**). No two-step code: a signed-in device and the password approved it.
6. The person's other devices are told of the new sign-in (after any new sign-in, by password too) and can remove it.

A wrong password counts in the sign-in throttle. Requests are limited per address. A locked account cannot approve.

**What it cannot stop:** someone who sends you their code and talks you into scanning it and typing your password. Gom cannot prove
the two devices are in one room. Scanning only inside Gom, the warning, the short life and the notice reduce it.

## 6. Setting up and recovery

- At their first sign-in after the change, a person sees one screen: save the recovery key and type its last group. Without it, keys
  would be made silently and someone whose phone breaks might never have seen theirs.
- The screen offers the key to the browser's or phone's password manager, so a new device fills it in by itself; copy and download too.
- Ways back in, easiest first: a signed-in device scans the new one's QR code (section 5); the password manager fills in the key;
  the person types it. A passkey (fingerprint or face) may be added later as another way, once tried inside the Android app; it is
  not available in the Linux app, and the key stays, since a deleted passkey would take its data with it.
- No PIN (H, 2026-12-18). Signal and Meta make a short PIN safe by limiting guesses in sealed hardware, which Gom does not have; from
  a copy of the data a PIN could be guessed offline **[inferred]**.
- Settings shows when recovery was set up, checks a typed key without changing anything, and makes a new one from any device. A new
  key does not protect against someone who already holds the old key **and** an old copy of the database.
- All devices and the key lost: the account still works; encrypted history is gone; friends see that keys changed.
- Keys can leave a browser: clearing site data, a private window, and Safari's removal of a site's storage after 7 days of use
  without visiting it. The recovery key brings them back. Signing out wipes them, for shared computers.
- Gom never asks for the recovery key in a chat or a message, and the screen that shows the key says so: people are talked out of
  such keys by someone posing as support (section 11).
- Removing a device ends its session, and the next message uses a new key without it. **Lost or stolen** also makes a new account key
  and recovery key, because that device held the old ones.

## 7. Encrypted chats

- Every one-to-one chat and group, with no switch. The announcement channel is not encrypted.
- Earlier messages stay as they were, with a line marking the start; the server can still read them.
- A person who joins a group by invite or approval reads once a member's device has let them in (section 4).
- A member who has not signed in since the change has no keys yet. The chat is encrypted anyway (H, 2026-12-18): when they set up,
  another member's device adds them and passes them the content keys of what was said since they became a member, never from before.
  Until one of those devices is online they wait. The others see a notice. This rests on the first account key seen (section 4): a
  tampered server could set one up in that member's name and be handed those keys, and only the safety number would show it
  **[inferred]**.

| Feature | In an encrypted chat |
|---|---|
| Text, edits, reactions, stickers, quotes | encrypted; the server keeps its rules (one reaction each, who may edit or take back) |
| List preview, reply quotes, pinned lines | made on the device; the server can no longer cut them from the words |
| Pictures, video, voice, files | prepared and encrypted on the sender's device, in chunks, each file with its own key; name and size on screen travel inside the message; small versions made and encrypted there too |
| Picture and video data | removed by the sender's device: a still picture redrawn (JPEG where the browser cannot write WebP, as Safari), a moving one cut as the server does now, a video stripped even when it cannot be converted. The server cannot check |
| Limits, storage page, trims | by size, kind and age: the server is told the kind (picture, video, voice, file) but cannot check it |
| Mentions | the ids stay readable so a mention can ring, and the server still keeps only current members. That the name is written in the words is checked by the sender's device, so a changed client could ring a member without writing it |
| Notifications | the words, opened on the device (below) |
| Search | in the open chat, as now, but on the device: it fetches the history newest first, opens it and shows matches as they come. No stored index |
| Forwarding out | allowed, with a warning; into an encrypted chat the file is encrypted again |
| Group name, picture, notices ("A added B"), profile pictures, sticker packs | readable by the server, which still processes the pictures |
| Password reset, owner's lock | sign-in only; neither gives or recovers keys |
| Account deletion | removes backups and device keys |

**Notifications.** Opening a message needs only its step's content key and AES-GCM, not MLS. A push carries no words.

- An open page, and the Linux app: the page opens the message and notifies, as now.
- A browser with Gom closed: the service worker reads the key from browser storage.
- The Android app: the push still carries ids only; the app fetches the message and opens it with a key the page handed it earlier,
  kept under the Android Keystore **[open: not tried]**. Without the newest key it says "Tin nhắn mới".
- Reply from a notification waits: the app would have to encrypt and sign too.

**Cost of search, measured on the laptop in Node 26 [verified 2026-12-18]:** 100,000 messages of 234 bytes opened and matched in
1.4 s. A phone, and the download of that much, are not measured.

**Content from others is untrusted.** A decrypted file is shown only as one of a fixed list of picture, video and sound types;
anything else is saved as a plain download, never opened as a page (a `blob:` address runs with Gom's own origin). A decrypted
message is read by a strict reader that drops what it does not know.

**The server could still** hold back, reorder or delete messages, or show an older edit. Signatures stop it writing or altering them.

## 8. What changes

- **Server:** tables for account keys, devices, key packages, MLS steps and group information, and wrapped backups; messages gain
  ciphertext, key number, device and signature, with an empty body; link requests are held in memory. Search, previews and push words
  are left to earlier messages only.
- **Page:** the MLS library, loaded as a separate file (the main script is about 173 KB compressed against the build's limit of 175,000
  bytes **[verified 2026-12-23, local build]**); keys in IndexedDB, as non-extractable Web Crypto keys where the library allows **[open]**; scanning and
  drawing QR codes (`qr` library lean **[open: not tried]**); `Permissions-Policy: camera=(self)`; `'wasm-unsafe-eval'` in the content
  policy if the library is WebAssembly **[inferred]**; `/privacy` rewritten.
- **Android:** the camera permission (not required to install), granted to Gom's own pages only; content keys from the page, and
  opening a message for its notification.
- **Also:** a QR code for the friend link and for invites.
- **Browser floor:** Gom supports Chrome and WebView 123, but Web Crypto's X25519 arrives in 133 and Ed25519 in 137
  **[verified: browser-compat-data]**. The library brings its own: see section 10.

## 9. Phases

| # | What | Done when |
|---|---|---|
| 1 | this document | agreed |
| 2 | throwaway prototype: OpenMLS and ts-mls; QR scanning | **done 2026-12-06**: ts-mls chosen (section 10). Not yet measured on a real phone or in the app's own web view |
| 3 | QR sign-in, new-sign-in notice, friend and invite QR; then device keys, backup, the recovery-key screen | a new device gets back its keys by both ways; the server's database holds no usable key. Held: built in the encryption session |
| 4 | encrypted one-to-one text, safety number, search on the device, notifications | two browsers talk; the database shows no words; a server-added device is refused |
| 5 | files, voice, video, reactions, edits | the untrusted-content rules have tests |
| 6 | groups | adds, removals and removed devices change the key |
| 7 | the Android and Linux apps carry their own pages; calls tied to chat keys | both apps run without page code from the server |
| 8 | our own review, written as an attacker | its findings answered |

Phases 3 to 8 are one release (H, 2026-12-06), whose number is chosen then (`docs/releases.md`: a minor if nobody must act, a major
if someone must). Threads are built after it.

**Merged before it is released (H, 2026-12-23).** Small pull requests go into `main` behind one server setting, off by default. Staging
turns it on; production stays off until the release, so a bug fix can still be released meanwhile.

- Off, the server refuses the new requests and pages show nothing new.
- Database changes run everywhere and only add, so they change nothing while it is off.
- Turning it on is one-way: the server does not start with it off once an encrypted message exists.
- It is removed after the release, since encryption has no switch.

**Phase 7** covers the Android and Linux apps (H, 2026-12-23); a browser always takes its pages from the server. Both ways of answering
the app's own page requests from inside it, keeping sign-in and notifications, are tried in a throwaway build first **[open: not
tried]**. Its design then says:

- how the server keeps serving older app versions, since bundled pages change only when the app is updated (a Linux package may wait
  weeks);
- how the Android app's own call screen, which runs outside the web view, checks the other side's keys.

Trust then rests on what builds and signs the apps: the repository, Google Play's signing and the package signing key.

**The review (H, 2026-12-23).** Nobody outside can review it, so we do: at least a tampered server adding a person or a device, a
removed member or device reading on, replayed and reordered steps, and hostile decrypted content. It will miss what an expert would
find, so the app and `/privacy` say it has not been independently reviewed.

## 10. The library, and what its youth costs (2026-12-06)

**Chosen (H): ts-mls 2.0.0**, pinned to that exact version. Prototype results, all **[verified]** in Chrome 158, Firefox 159 and WebKit 27.2
with the strict content policy (no `eval`, no WebAssembly): a group of several members, add, remove, an update, a new device joining by
external commit, two devices sending at once, and content keys from the exporter. About 349 KB (104 KB compressed) with the
post-quantum suites; saved state 8 KB (30 KB with the hybrid key). OpenMLS has no official JavaScript package, its experiment is a
1.4 MB WebAssembly file needing `'wasm-unsafe-eval'`, and it could not process another member's step, so groups beyond two did not work.

- **Suite:** `MLS_256_XWING_AES256GCM_SHA512_Ed25519` (X-Wing: ML-KEM-768 with X25519). It needs no Web Crypto X25519 or Ed25519, so
  Chrome 123 works. The Ed25519 signature is a short shim of ours over `@noble/curves`.
- **Not final:** the standard numbers for the post-quantum suites are in an IETF draft still on its way to an RFC (draft-ietf-mls-pq-ciphersuites,
  version 08, read 2026-12-18: moved from the IESG's meeting of 2026-12-17 to 2027-01-07 with two objections open, IANA has not agreed,
  no RFC number). ts-mls uses temporary private numbers (0xf007 to 0xf018) and nothing there follows the draft's. The draft's hybrid is
  MLKEM768X25519, which ts-mls 2.0.0 does not have, so moving off X-Wing is a real move (point 2) **[inferred]**. The signatures are Ed25519, which a quantum computer would break; only recorded traffic is
  protected. ts-mls also has ML-DSA suites for later.
- **Young:** one main maintainer, no audit, nine advisories in 2026 (two high: a removed member could read on, and old keys were kept),
  all fixed in 2.0.0, still the newest on 2026-12-23 **[stated by its advisories; code not re-read]**. Phase 8 does not replace an audit.

What this changes in the design:

1. **The suite is recorded with every encrypted chat** (a number beside its group), so a chat is never read with the wrong suite.
2. **A "move to the standard suite" operation is designed before it is needed.** A group cannot change suite; the move makes a new group
   under the new suite and carries the kept content keys over, so history stays readable. Members are told with a notice. Until the
   operation exists, no suite is changed.
3. **Pinned, and updated on purpose.** An update runs our tests first: the prototype's checks become permanent tests, plus one that loads
   saved group state written by the previous version with the new one **[not yet written]**. Its advisories are read at every release.
4. **History does not depend on the library.** Content keys are kept in each person's backup (section 3). If a bad update breaks a
   group's saved state, a new group is made and old messages still open; only agreeing keys for new messages restarts.
5. **Unmeasured:** a real phone's camera and speed, the app's own web view (the emulator's is version 133), Firefox 125, Safari 17.5, and
   OpenMLS beyond two members.

## 11. What is taken from Signal (2026-12-18)

Read from Signal's published pages, not its code. Its practices are taken, not its code or protocol: `libsignal` has no browser
build and says use outside Signal is unsupported, and writing its protocol ourselves would be our own cryptography with nobody to
review it. MLS stays.

| Signal | Here |
|---|---|
| Post-quantum key agreement beside the classical one; signatures stay classical | the same stance as our suite; never claim more |
| Each device has its own keys; a new one is linked by QR code; encryption has no switch | sections 1, 3 and 5. History is already on the server, so step 4's keys are all a new device needs |
| Backups under a long recovery key the server never sees | sections 3 and 6, 64 characters |
| Fingerprints can be compared, and a changed key is flagged | section 4 |
| Group calls: each person makes a key, sends it in encrypted messages, and replaces it when anyone joins or leaves; frames are encrypted | not needed: a room is peer to peer, so its media is already encrypted between devices (Calls, below) |

It does not cover history kept on the server (we keep old content keys), protecting a browser from a changed page, or hiding who is
in a group (not a goal, section 1).

**Calls [open]:** one-to-one calls and rooms are peer to peer, encrypted in transit, and the server cannot hear them but carries
their set-up. Signing each call's fingerprint with the device key would stop it standing in the middle. Android's WebRTC library
says it turns post-quantum key exchange on by default **[stated in its release notes]**; no call has been measured.
