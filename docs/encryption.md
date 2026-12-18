# End-to-end encryption and QR sign-in: the design

Written 2026-12-05, before any code; section 10 added 2026-12-06 after the prototype. **Nothing here is built yet.** On 2026-12-06 H held
phases 3 to 8 for one encryption session and one release after it; 2.0.0 is what was already on `main` (it has no encryption and no QR; H chose that number the same day). The
QR scan and its typed-code alternative are deferred to that session (section 5). Claims are **[verified]** (seen in real output that day), **[inferred]**
(reasoned, not tried) or **[open]** (waits for the prototype or a later design). H agreed the design on 2026-12-05.

## 1. Why

Family and friends should be safe if the server is stolen or copied, or Cloudflare is compromised. Encryption is each chat's
choice, never forced, and must not make a new phone a chore.

| Threat | Protected | Not protected |
|---|---|---|
| Server stolen, database copied | contents of encrypted chats | who, when, where, sizes, names, anything not encrypted |
| Cloudflare compromised, Android app | the same, once the app carries its own pages (phase 7) | passwords and sessions pass through Cloudflare |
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
- Every message is signed over: chat, sender, client id, kind, key number, revision (for edits) and the ciphertext.

## 4. Who may be added

- The server orders MLS steps: exactly one is accepted for each step number. A message under an old key is refused.
- A new **device** of a member is accepted when its certificate chains to the account key already known for that person.
- A new **person** is added only by a member's device, after that member's own action, and every member sees a notice. An invite or a
  join approval cannot put someone into an encrypted group: they are added after they have set up.
- The server alone can add neither. The first account key seen for a person is trusted; a later change puts a notice in every
  shared chat. The safety number (digits and a QR code, compared in person) checks the first one.

## 5. QR sign-in (also for accounts without encryption)

**Deferred (H, 2026-12-06), together with its alternative, to the encryption session.** Estimated at about 600 lines of server and page
code with about as many of tests, a second Android change (the camera permission in the app's web view) and a new dependency (`qr`),
for a convenience that only matters once a new device must receive keys **[inferred]**. The alternative, a typed pairing code (the new
device shows 8 characters; a signed-in device types them and the password), is about 350 lines with no camera and no Android change, and
is the lean when this is taken up again. Without either, a new device with encrypted chats would need the typed 64-character recovery key.
The new-sign-in notice (step 6) and QR codes for the friend link and invite link (section 8) were also left out of 2.0.0 and wait with it.
What follows is the design as agreed on 2026-12-05.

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

- Nothing to do until a person turns encryption on. Then one screen: save the recovery key (password manager, copy, download) and
  type its last group.
- Adding a device: QR code first; the password and the recovery key when no signed-in device can scan.
- Settings shows when recovery was set up, checks a typed key without changing anything, and makes a new one from any device. A new
  key does not protect against someone who already holds the old key **and** an old copy of the database.
- All devices and the key lost: the account still works; encrypted history is gone; friends see that keys changed.
- No short PIN: it could be guessed offline from a stolen database.
- Gom never asks for the recovery key in a chat or a message, and the screen that shows the key says so: people are talked out of
  such keys by someone posing as support (section 11).
- Removing a device ends its session, and the next message uses a new key without it. **Lost or stolen** also makes a new account key
  and recovery key, because that device held the old ones.

## 7. Encrypted chats

- One-to-one: one asks, the other accepts. A group: the leader turns it on; everyone is told. It cannot be turned off.
- A group can be turned on before everyone has set up. The others read from the day a leader or deputy lets them in.
- Earlier messages stay as they were, with a line marking the start.

| Feature | In an encrypted chat |
|---|---|
| Text, edits, reactions, stickers, quotes | encrypted; the server keeps its rules (one reaction each, who may edit or take back) |
| Pictures, video, voice, files | prepared and encrypted on the sender's device, in chunks, each file with its own key; name and size on screen travel inside the message; small versions made and encrypted there too |
| Limits, storage page, trims | by size, kind and age: the server is told the kind (picture, video, voice, file) but cannot check it |
| Mentions | the ids stay readable so a mention can ring |
| Notifications | "New message", with no words |
| Search | none at first |
| Forwarding out | allowed, with a warning; into an encrypted chat the file is encrypted again |
| Group name, picture, notices ("A added B") | readable by the server |
| Password reset, owner's lock | sign-in only; neither gives or recovers keys |
| Account deletion | removes backups and device keys |

**Content from others is untrusted.** A decrypted file is shown only as one of a fixed list of picture, video and sound types;
anything else is saved as a plain download, never opened as a page (a `blob:` address runs with Gom's own origin). A decrypted
message is read by a strict reader that drops what it does not know.

**The server could still** hold back, reorder or delete messages, or show an older edit. Signatures stop it writing or altering them.

## 8. What changes

- **Server:** tables for account keys, devices, key packages, MLS steps and group information, and wrapped backups; messages gain
  ciphertext, key number, device and signature, with an empty body; link requests are held in memory. Search, previews and push words
  skip encrypted messages.
- **Page:** the MLS library; keys in IndexedDB, as non-extractable Web Crypto keys where the library allows **[open]**; scanning and
  drawing QR codes (`qr` library lean **[open: not tried]**); `Permissions-Policy: camera=(self)`; `'wasm-unsafe-eval'` in the content
  policy if the library is WebAssembly **[inferred]**; `/privacy` rewritten.
- **Android:** the camera permission (not required to install), granted to Gom's own pages only; generic notifications.
- **Also:** a QR code for the friend link and for invites.
- **Browser floor:** Gom supports Chrome and WebView 123, but Web Crypto's X25519 arrives in 133 and Ed25519 in 137
  **[verified: browser-compat-data]**. The library brings its own: see section 10.

## 9. Phases

| # | What | Done when |
|---|---|---|
| 1 | this document | agreed |
| 2 | throwaway prototype: OpenMLS and ts-mls; QR scanning | **done 2026-12-06**: ts-mls chosen (section 10). Not yet measured on a real phone or in the app's own web view |
| 3 | QR sign-in (or the typed code), new-sign-in notice, friend and invite QR; then device keys, backup, recovery | a new device gets back its keys by both ways; the server's database holds no usable key. Held: built in the encryption session |
| 4 | encrypted one-to-one text, safety number | two browsers talk; the database shows no words; a server-added device is refused |
| 5 | files, voice, video, reactions, edits | the untrusted-content rules have tests |
| 6 | groups | adds, removals and removed devices change the key |
| 7 | the app carries its own pages; calls tied to chat keys | the app runs without page code from the server |
| 8 | an outside review | its findings answered, before Gom calls this safe |

Phases 3 to 8 are one encryption session and one release (H, 2026-12-06), after 2.0.0, whose number is chosen then (`docs/releases.md`: a minor if nobody must act, a major if someone must); nothing of them is released before. Phase 7 has its own design first: how bundled pages keep sessions and versions, and how the app's own call screen, which runs outside
the web view, checks the other side's keys **[open]**. Until phase 7, app users are protected from a stolen server, not from Cloudflare.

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
  all but possibly one low-severity item fixed in 2.0.0 **[stated by its advisories; code not re-read]**. Phase 8 is the answer to this.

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
| Each device has its own keys; a new one is linked by QR code | sections 3 and 5. History is already on the server, so step 4's keys are all a new device needs |
| Backups under a long recovery key the server never sees | sections 3 and 6, 64 characters |
| Fingerprints can be compared, and a changed key is flagged | section 4 |
| Group calls: each person makes a key, sends it in encrypted messages, and replaces it when anyone joins or leaves; frames are encrypted | the plan for big rooms through the forwarding server: SFrame (RFC 9605), keys sent in the group's encrypted messages |

It does not cover history kept on the server (we keep old content keys), protecting a browser from a changed page, or hiding who is
in a group (not a goal, section 1).

**Calls [open]:** one-to-one and small rooms are peer to peer, encrypted in transit, and the server cannot hear them but carries
their set-up. Signing each call's fingerprint with the device key would stop it standing in the middle. Android's WebRTC library
says it turns post-quantum key exchange on by default **[stated in its release notes]**; no call has been measured.
