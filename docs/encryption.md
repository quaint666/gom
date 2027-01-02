# End-to-end encryption and QR sign-in: the design

Written 2026-12-05, before any code; section 10 added 2026-12-06 after the prototype. **By 2026-12-29 phases 3 to 7 are built, behind the setting, and none is published (section 9).** An earlier note, kept for the history: **Built so far, behind the setting: the keys, the recovery screens, linking by QR code (§3, §5, §6), encrypted one-to-one text (§4, §7) and handing earlier keys to a friend who set up later (§7).** On 2026-12-06 H held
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

**What the server keeps of them (H, 2026-12-24).**

- A content key in a person's backup is its own row: person, **generation** (1 for the first keys, one more after each start-over),
  chat, key number, and the key sealed under the backup key. A device adds rows without the password. No request changes or removes
  one, so no device can lose what another put there; rows are given to their own person only, and only those of the keys they have
  now. Account deletion removes them.
- Account keys and devices that are replaced are **retired, not deleted**: they do nothing more, and their public halves stay so
  what they signed can still be checked. A start-over retires both; a second device on the same session retires the first. A retired
  device is not told to wipe: only a removed one is.

## 4. Who may be added

**Key steps of a one-to-one chat (2026-12-24).** A chat's keys are made by the first device that needs them (step 1). Every other
device publishes one **key package** (`PUT /api/keys/package`), and whoever is about to send **adds** the devices not yet in the
group with an MLS Add and Welcome, so that they can read what is sealed from then on even while away (corrected 2026-12-25: with
external commits alone a friend could not read a first message). A device nobody has added yet adds itself by an external commit
from the group information the server holds. What was sealed before a device was in the group it has only from its person's backup. The server keeps the steps (`PUT /api/keys/chats/{id}/steps/{n}`), takes exactly one per number, records the
suite at step 1, and hands both members each other's public account keys and devices. It cannot read a step; whether the device
a step adds is really that person's is checked by the members' devices against the account key. Each step also says which devices
are in the group; once one of them is removed or retired the keys are **out of date** until a step leaves it out.

**Which group it is.** A group's id is its chat's: a welcome or group information made for another chat is refused. A one-to-one
chat's group has nothing in its context, and a step or group that puts something there is refused (E2E-101).

**Never backwards.** The libraries cannot tell an old welcome or old group information from a new one, so a device joins only at a
key number past the last it held (E2E-102).

**Joining again.** A device that is in the tree already, as when its welcome has been deleted or it cannot apply a step, adds itself
in its old place (an external commit with resync). In a one-to-one chat too it may take out no device of the other person.

**Who is in it (2026-12-25).** A device takes the server's list only when it is two people, itself and the one first seen for that
chat; otherwise nothing is added, pinned, handed or sealed. Who was first seen travels with that person's sealed pin, so the
person's other devices know it; a server that also withholds the pins is believed once by a new device, as with a first account key.

**Key packages run out (2026-12-25).** One lives 83 days (OpenMLS allows no more than 84). A device makes a new one after a week,
keeping the replaced private halves as long as a welcome may still be for one. A package the sender cannot use is left out of its
step and named in it (`unusable`), and the server drops it, since it would otherwise call the keys out of date for good; its device
publishes another at its next start.

**On the device (`Scripts/e2e/`, 2026-12-24).**

- A device's MLS credential names its person, its id and its account key's certificate; its MLS signature key is its device key.
  A device a step brings in must be certified under the person's account key **as pinned on this device**; one already in a group may
  be under an earlier one, and is taken out before anything is sealed. A changed key is taken with a notice, or, for a person marked
  verified, waits for approval. So does a key that had already been replaced, offered again, for anybody (E2E-69): a server restored
  from an old copy costs each friend one approval.
- The key number is the MLS epoch plus one, the server's step number. The content key is the MLS exporter's output for the chat.
- A message is sealed with AES-256-GCM under HKDF of the content key, the sender and the client id, so one reported message can be
  opened by its own key. The device key signs, length before each part: chat, sender, client id, the message answered, key number,
  revision and ciphertext.
- Group state is saved only after the server has taken the step, under one Web Lock per chat.

- The server orders MLS steps: exactly one is accepted for each step number. A message under an old key is refused.
- A step is a commit. A device refuses a proposal sent on its own and keeps nothing of it: a library would hold it for that
  device's next commit, which a device that never saw the proposal cannot follow (E2E-95).
- A new **device** of a member is accepted when its certificate chains to the account key already known for that person.
- A new **person** is added only by a member's device, after that member's own action, and every member sees a notice. An invite or a
  join approval cannot put someone into an encrypted group: they are added after they have set up.
- The server alone can add neither. The first account key seen for a person is trusted; a later change puts a notice in every
  shared chat. The safety number (digits and a QR code, compared in person) checks the first one.

## 5. Linking a device by QR code

Changed on 2026-12-23 (H) from signing in by QR code: **the code hands over keys and nothing else.** A new device signs in with the
password (and the two-step code) as it does today, then gets its keys from a device that has them, with nothing to type. The typed
recovery key stays as the other way. Offered only with encryption on.

**A computer only shows codes; phones and tablets scan (H, 2026-12-31).** A computer is one used mainly with a mouse, the Linux
app included: holding a computer up to another device's screen is the awkward way round. So there are two directions, by which
side has the keys. Between two computers there is no scanning, only the recovery key.

| Who has the keys | Who shows the code | The code holds |
|---|---|---|
| a phone or tablet | the new device (a computer, or another phone) | the request and the new device's public key (`GOM LINK 1`) |
| a computer | that computer | the request and a one-time secret (`GOM LINK 2`) |

| Approach | A scanned code gives | Note |
|---|---|---|
| **Keys only (chosen)** | the account's keys, to a device already signed in to it | a code sent by someone else gives them nothing unless they already have the password |
| Sign in and keys (the 2026-12-05 design) | a session and the keys | nothing to type at all, but talking someone into one scan and their password takes the account |
| Keys only, with check digits typed across (as Matrix) | the same as the first | guards against a server swapping the key, which it cannot here (below) |

### The new device shows the code

1. The new device, signed in and without keys, makes a one-time key pair and asks the server for a request: one use, 2 minutes, tied
   to its session.
2. It shows a code holding the request's id and the public key. The public key is **only** in the code, never sent to the server, so
   the server cannot answer in the phone's place or seal keys of its own to it **[inferred]**. The code is not a web address, so
   another camera app can do nothing with it.
3. On a phone or tablet with keys, Settings › Encryption scans it, shows the new device's name and a plain warning, and asks to
   confirm. No password: whoever holds the other end has already signed in with it. Scanning is reached only from inside Gom
   (Settings, or the screen asking for the recovery key), never from a link. A device with no camera (or with it refused, or an
   Android app from before this) says to make a new recovery key and type it on the new device (H, 2026-12-24).
4. That device sends the account key and backup key sealed to the scanned key with HPKE (RFC 9180, as Matrix does), bound to the
   person and the request. The server passes it only to the session that made the request, and only from a session of the same person.
5. The new device opens it, checks the keys against the account key and backup the server holds, makes its own device key and
   certifies it, as after typing the recovery key.

### The computer with the keys shows the code

The public key now travels through the server, so a secret that does not is what stops the server answering with a key of its own.

1. The computer (Settings › Encryption) asks for a request as above, makes a 32-byte one-time secret and shows a code holding the
   request's id and the secret. The secret is **only** in the code and is never sent.
2. The new phone or tablet, signed in and without keys, scans it (from the screen asking for the recovery key, or Settings ›
   Encryption), makes a one-time key pair and sends its public key and a stamp: HMAC-SHA256 with the secret over
   `gom/link/ask/v1`, the person, the request and the public key. The server takes one such scanner, a session of the same person
   other than the one that showed the code.
3. The computer checks the stamp. A wrong one is refused and nothing is sent. Otherwise it shows the new device's name and a
   warning, and waits for the person to confirm.
4. It seals the two keys to that public key (the same HPKE) and adds a second stamp over `gom/link/answer/v1`, the person, the
   request, the public key and the sealed bytes. The server hands this only to the scanner, once.
5. The phone checks the stamp before opening anything, then does step 5 above.

**The key pair is X25519,** from a library that does not need Web Crypto's X25519 (section 8's browser floor): `@hpke/dhkem-x25519`
with `@hpke/core` 1.10.1 (HKDF-SHA-256, AES-256-GCM), never `@hpke/core`'s own class of the same name, which uses Web Crypto's. Codes
are drawn and read by `qr` 0.7.2. A code's words are `GOM LINK 1` or `GOM LINK 2`, the request's id and 32 bytes; the sealed keys are
bound to the person and the request (HPKE `info`). A
post-quantum key does not fit a code a phone can read; the new device's public key never reaches the server, so recorded traffic
lacks what a quantum computer would need **[inferred]**.

**What it cannot stop:** someone who already has a person's password, and talks them into scanning a code, gets their keys and so
their history: by getting them to scan a code, or to send a picture of the code their computer shows and then confirm the device
it names. Gom cannot prove the two devices are in one room. The new-sign-in notice is the backstop. A server that serves changed
page code can read the secret too, as it could the keys (section 2).

**New-sign-in notice.** After any new sign-in, encryption on or off, the person's devices that were signed in before it say so until
answered, with a notification where they are on. "It was me" clears it everywhere; "Not me" ends the new session and leads to
changing the password. A session cannot answer about itself or one older than it. It is a backstop only: in a study of 229 people,
22% of those told of a sign-in that was not theirs changed their password (Markert and others, CHI 2024).

**Learned from others (read 2026-12-23).** Attacks on linking get the victim to approve the attacker's device: fake Signal codes
(Google Threat Intelligence, February 2025) and WhatsApp pairing codes typed for a stranger (Gen Digital, December 2025, as
reported). Signal's answer was to start linking only from inside the app. RFC 10027 says warnings alone cannot stop such attacks. A
study of 109 websites' QR sign-in found flaws in 43%, most often a code not tied to the session that asked for it (USENIX Security
2025). Friend and invite codes come later.

## 6. Setting up and recovery

- At their first sign-in after the change, a person sees one screen: save the recovery key and type its last group. Without it, keys
  would be made silently and someone whose phone breaks might never have seen theirs. This screen cannot be put off.
- On another device the screen that asks for the key **can be put off** (H, 2026-12-24): Chats opens and keeps a bar leading back.
  Otherwise someone without the key at hand had no chats and no calls, and could only start over or sign out.
- The screen offers the key to the browser's password manager where the page can do that (`PasswordCredential`, Chromium only, and not in the Linux app, which has nowhere to save it);
  elsewhere it says to paste it in by hand. Each key is saved under a name with the time it was made, so an older one is never written
  over before the server has taken the new one. Copy and download too.
- A password field that holds a recovery key in the form Gom writes it is not sent, whichever form it is in (`api.ts`). The key typed
  some other way (small letters, no dashes) is not recognised: anything looser refused real passwords.
- A key the person saved and the server did not take (keys set up or replaced elsewhere meanwhile) is said to be **not in use**. A
  start-over names the keys it replaces, so one cannot undo another unseen.
- The person's other devices are told of every new encryption device, start-over and new recovery key (H, 2026-12-24): a card in Gom
  and a notification, to the sessions older than the one that did it.
- Keys the server no longer matches are kept aside, not deleted, until new ones are in place (a server restored from an old copy
  would otherwise cost them). A browser holds one person's keys: opening Chats wipes anyone else's.
- In the browser, a device whose kept keys are whole draws the chats first and asks the server behind them; an answer that does not
  bear them out (or a device that had to be added to this sign-in) loads Chats anew, where the screens above apply (E2E-124).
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
- Signing a device out from Settings, one or all others, removes its record; the device wipes its keys when it next reaches
  the server, which tells it the person ended it (`ended_by_you`). "All others" does this also for devices whose session had
  already ended (a password change, a reset, run out). A device that never comes back keeps them, so a lost or
  stolen one still calls for new keys: Settings › Encryption › "A device was lost or stolen" (below).
- Removing a device ends its session, and the next message uses a new key without it. **Lost or stolen** also makes a new account key
  and recovery key, because that device held the old ones.
- The screen (`Scripts/settings/replacekeys.tsx`) says what replacing cannot do, asks the password, a new one and the two-step code,
  and sends nothing until the new recovery key is saved and its last group typed. A phone's code may have run out by then: it is
  asked again, and the same saved key is sent with it.

**Replacing the keys (H, 2026-12-25; E2E-64 to E2E-69).** `POST /api/keys/replace`, one request taken whole or not at all, so there
is never half a replacement, and a thief with the old password cannot sign back in between steps. Under the person's lock and their
chats' and groups' locks (a handover to them takes the chat's lock too) the server checks the password, the two-step code and
`replaces`, retires the old account key, stores the new keys as the next generation, ends every other session as ended by the person,
removes every other device (this browser's old one is retired), changes the password, forgets the other known browsers, and tells the
friends' pages. The new device and its key package are in the request, so there is never a moment without a device of theirs to add.

| Field | Bytes, base64 |
|---|---|
| `password`, `newPassword`, `code` | text; `code` with two-step on |
| `replaces`, `accountKey` | 32 each: the account public key now held, and the new one |
| `wrappedKey`, `data` | as at setup |
| `encryptionKey`, `encryptionCertificate` | 32 and 64, as `PUT /api/keys/encryption` |
| `device` | `id`, `publicKey` 32, `certificate` 64, `keyPackage` |
| `keys[]` | `conversation`, `number`, `sealed` 60: nonce and AES-256-GCM under the new backup key, bound as every content key |
| `unreadable[]` | `conversation`, `number`: held by the server, and this device cannot open it |
| `pins[]` | `about` (a friend's id, or the person's own for their earlier keys), `sealed` |

Answers: 204, or `{backupCode}` when the backup code was used; `keys_changed` (the keys named are not the ones held),
`keys_behind` (the backup or a handover holds a key named in neither list: gather again), and the password change's refusals. The
same request again is answered 204. `GET /api/keys/content` and `GET /api/keys/handover` give all the caller's rows of every chat, 500
at a time (`{keys, more}`; the next page with `?after=<conversation>&number=<n>` of the last row).

The old generation's rows stay (E2E-32) and are given out no more; so a later copy of the database with the old backup key still
opens them. A friend's device hands nothing to the new key (E2E-56, unchanged): a message sealed afterwards while this person has no
device in the chat stays unreadable to them.

**On the page (`Scripts/e2e/replace.ts`).** Before sending, the device catches up every one-to-one chat, then gathers each content
key from its own storage, the backup and the handovers, seals each under the new backup key, and seals its pins again, with a row
about the person that lists their earlier account keys. A device whose keys were set aside (replaced elsewhere) may do the same: it
sends what it holds and names the rest as unreadable. The new keys are kept beside the old ones (`next`) until the server answers.
A lost answer also loses the new session cookie: the person signs in with the new password, and the next start asks the server
which keys are theirs; if not the new ones, the saved recovery key is said to be not in use (E2E-24). A refusal keeps nothing.

## 7. Encrypted chats

- Every one-to-one chat and group, with no switch. The announcement channel is not encrypted.
- Earlier messages stay as they were, with a line marking the start; the server can still read them.
- A person who joins a group by invite or approval reads once a member's device has let them in (section 4).
- A member who has not signed in since the change has no keys yet. The chat is encrypted anyway (H, 2026-12-18): when they set up,
  another member's device adds them and passes them the content keys of what was said since they became a member, never from before.
  Until one of those devices is online they wait. The others see a notice. This rests on the first account key seen (section 4): a
  tampered server could set one up in that member's name and be handed those keys, and only the safety number would show it
  **[inferred]**.

**Handing over (2026-12-25, one-to-one chats).** Each account publishes an **encryption key** (X25519, made from the account secret, so all
its devices have it) with the account key's signature. A device of the other member seals each content key the friend has no copy of
to it (HPKE, bound to the chat, the person and the key number), signs that with its device key, and the friend's device checks both,
keeps the key and adds it to its own backup. Keys are handed only to the first account key a person has had: after a start-over
nothing more is handed to them. It happens when the other member opens or writes in the chat. New keys are **not** also sealed to
both accounts: a lost phone holds its account secret, and would then read on from a copy of the database (H, 2026-12-25).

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

**Notifications.** Opening a message needs only its step's content key and AES-GCM, not MLS. A push carries no words. A notification
shows them only at the level "words", never for a chat whose words are hidden, and only after the page's own checks
(`Scripts/e2e/opening.ts`, used by both): else "Tin nhắn mới" (E2E-62).

- An open page, and the Linux app: the page opens the message and notifies.
- A browser (built 2026-12-25): where the device may show words, the push says so (`sealed`: how many characters, and what to call a
  sticker). The service worker loads `notice.js`, reads the message and the chat's people with the session, and opens it with the
  content key and the pinned keys already in browser storage. It writes nothing and carries no MLS, so it does not fetch a missing key
  or meet a new person or a changed key: until a page has done that, the notification says "Tin nhắn mới". So does one that is not
  answered in 5 seconds.
- The released Android app says "Tin nhắn mới" and offers no Reply: it has no keys.
- The native app (built 2026-12-27) takes the same push, fetches the message and opens it with the phone's keys, and offers a
  sealed Reply in a one-to-one chat or a group **[open: not tried on a phone]**.

**Cost of search, measured on the laptop in Node 26 [verified 2026-12-18]:** 100,000 messages of 234 bytes opened and matched in
1.4 s. A phone, and the download of that much, are not measured.

**Content from others is untrusted.** A decrypted file is shown only as one of a fixed list of picture, video and sound types;
anything else is saved as a plain download, never opened as a page (a `blob:` address runs with Gom's own origin). A decrypted
message is read by a strict reader that drops what it does not know.

**The server could still** hold back, reorder or delete messages, or show an older edit. Signatures stop it writing or altering them.

**What the server refuses in an encrypted chat (H, 2026-12-24).** A chat is encrypted from the first step of its keys. From then:
readable words, stickers, reactions and every readable file, and every readable edit, of an older readable message too.
A send names the key number it was sealed under; it is refused unless that is the newest, the sending device is in the keys and no
listed device has since been removed or retired (the page then moves the keys on and sends again).

**Edits and reactions (server and web page built 2026-12-26).** An edit is sealed and signed again under the newest key
with the next revision number, which is part of what is sealed and signed; the server takes only that number, keeps only the newest,
and refuses an edit of a message sent readable. A reaction is 44 sealed bytes, whichever emoji, with a signature; it replaces that
person's readable one. Both are refused under old keys as a message is. A report opens with the stored revision. Someone who signed
a message, a reaction, a key step or a handover leaves their public keys behind, retired, when their account is deleted.

**Groups (server, 2026-12-26).** A group counts as encrypted once it has keys; until then it stays readable, so it is not left unable to
write. From then the server refuses there readable words, stickers, reactions (taking one away is
still allowed), edits, readable files and copies.

**A group's keys on the server (2026-12-26).** A step says who it is for (`people`); the server cannot read
the signed list inside the group, so it holds what the step's maker says. It takes a group's step only from a member the step before
listed (anyone for the first). A device in the keys may list any current members and their devices; a device joining by itself (one not
in them) lists the same people and no device but those already there and its own. No step holds more than
`Encryption__DevicesPerPerson` (5) devices in use of one person. Commit, welcome and group information are at most 1 MiB each.
The keys are out of date, and a send is refused, from a removed or retired device in them, someone listed no longer being a member, or
anyone coming or going since the last step; a device or person missing from them blocks nothing. A member is given the steps and
welcomes made after they joined. Each of their devices is marked `wanted`: in use, its session used within
`Encryption__UnusedDeviceDays` (30), at most 5 a person, those in the keys first and then the latest used; a key package is given only
for a wanted device not yet in the keys. `stepAt` is when the newest step was made, for the refresh after 7 days. A sealed message's
mentions and "@all" travel beside it, and its notification offers no Reply.

**A group's keys on a device (web, 2026-12-26).** `Scripts/e2e/group.ts` brings a device up to a group's keys, and `groups.ts`
with `groupviews.tsx` is what the page shows of it. A group gets its keys with the first thing sent there from a device that has
its person's keys, never by being opened; from then the server takes nothing readable in it (section 7). A device without them
writes there as before until then.

- **The member list** (`list.ts`) is group context extension `0xF0A0` (private use). Data: `0x01`, base (u32), count (u16), then for
  each person by ascending id: id (16 bytes, its hex digits in order), key length (1 byte, 0 or 32), account key, first key number
  (u32), all big-endian. The group's `required_capabilities` is exactly `[0xF0A0]` (no proposal or credential types), every
  device's key package says it has it, and the context holds nothing else. `key number = base + epoch + 1`; base 0 for a chat's
  first group. `tests/vectors/group-keys.json` holds the list's bytes and group information to take and to refuse.
- **Checks** (`rules.ts`), before a step or an offered group is kept, also for a step that takes the checking device out: a
  member's commit only adds, removes and replaces the list; a device joining by itself changes no extension and takes out at most a
  place of its own person; every device is of a listed person and certified under the listed key (one already there also under an
  earlier key); the base and an entry's first number never change, a new entry's is the step's; a member's key in the list changes
  only to one the server gives or this device has pinned, never to none.
- **Catching up.** The first device to need keys lists every member the server names and is told who they are. A person with no
  keys yet is listed without one, and the next step of a member's device writes it. A step is made when the server calls the keys
  out of date, when a wanted device of a listed person is missing (25 adds a step), or when the list must change: someone gone is
  taken off with their devices in the same step. A device whose person is not listed with the key it holds sends nothing and is
  told it waits, as is one past the limit of 5. A verified person's changed key: the step is applied, and nothing is made or
  sealed. A device from before its person left drops what it held and joins anew.
- **On the page.** Above the message field: who waits to be let in, with **Cho vào**, or why this device cannot send (it waits, it
  is the sixth, or the keys are stuck), with what was typed kept. Adding or approving someone in the app lists them in the same act.
  In the group's information: who the keys are for, with each one's safety number; a waiting key is approved there only for someone
  who is not a friend. In the thread: where encryption starts, who the first keys were made for, who added whom, and a changed
  key. A step older than 7 days (`Encryption__KeyRefreshDays`) is replaced before sealing, one-to-one too. A group gone from the
  person's list, which the server answers as not theirs, has its keys deleted from the device.
- Edits, reactions, forwarding and stickers work in a group with keys as in a one-to-one chat. In a group without keys an edit or a
  reaction stays readable and makes none; a file passed on there is sealed, as anything sent there is.
- **Earlier keys** (`handing.ts`). After a sync a device hands each listed person what they lack, from their first number in the
  list, only under the account key the list holds and never to one that replaced another. A handed key is kept only once it opens
  a message or reaction of its number, and every one handed for that number is tried; one from a person who has left is not taken.
  Keys handed to a person are read when a message is next opened: a thread already on the screen is not opened again by itself.
- **Former members** (`former.ts`) are asked for when a message or reaction names a sender who is not in the group. Their keys
  are kept apart, never pinned, and used to check signatures only; without an earlier pin their messages say "not checked".
- **Mentions** (`named.ts`): the sender puts the ids and "@all" beside the sealed words; the receiver keeps a mention of itself,
  or "@all", only if the opened words hold it. The chat list's "@" mark still comes from the server's ids, and so does a
  browser notification below the level "words", which opens nothing. A person renamed since is not lit.
- **Search** in a group with keys reads and opens the history on the device, as in a one-to-one chat.
- **Notifications** of a group say before the opened words who wrote, and that this person is named where the words hold it; the
  push carries those leading words (`sealed.plain`, `sealed.lead`), since the server knows the language and the sender.
- **Joining again and starting again** (E2E-89; `chat.ts`, `group.ts`, `restart.ts`). A device that cannot apply a step, or meets
  a new start, drops nothing yet: it comes in by the welcome or the group information, judged by what it last held (`inPlaceOf`
  in `rules.ts`): the numbers carry on, and in a group nobody listed before reads more, and nobody is new up to the start. Where
  that fails the chat says its encryption keys are broken and offers "Tạo lại khóa". A group's list for the new start is the one the device
  last held, or, for one that held none, what the group information says where it can be read; with nobody of that list left, any
  member, from the server's members, and is told so. A one-to-one chat's new group carries a list naming nobody, only the number
  it counts on from (E2E-101). A device that held no keys takes a new start as it takes any first group. Not covered: a new
  device whose group information cannot be read offers no new start in a group; and a device that was away while someone was let in
  and the keys then started again refuses that start, if it could not follow the steps up to it.

**Starting the keys again (2026-12-26; the server and the web page; the app starts and takes one too).** One bad step (junk from a member's device) would otherwise
stop a chat for good: nobody can follow it, and the server cannot tell. A step with `restart: true` is a new MLS group of the
restarting device alone: the next number, no commit, no welcome, `devices` that one device; numbers carry on, so earlier messages
stay readable. In a one-to-one chat either friend may send it. In a group, a current member whom the newest step lists, or whom a
step has listed since they joined (`conversation_members.listed`), so that a bad step dropping everyone from the list does not lock
them out; with no such member left, any current member. `people` names only those. A read gives `restart` (`{number, device}`, the
newest after the caller joined) and marks the step; a welcome from before it is not given. The suite may change with it. Whether to
take it is each device's to check. Two at once: the server takes one.

**A group's history on the server (2026-12-26; the web page uses it).**

- **Handing over.** `POST /api/keys/handover/{id}` in a group takes keys from one listed member for another, friends or not, and only
  numbers after the receiver joined. Each device's row is kept apart (`group_handovers`), so a wrong key from one does not stand in
  the way of another's; the receiver is given all of them and tries each. A group's `lacks` is ranges, `[[first, last]]`: what
  neither the person's backup nor **the asking person's** handovers have. A one-to-one chat's stays a list of numbers.
  `GET /api/keys/handover` never ends a page between two rows of one number, so `?after=&number=` still names the next page.
- **Former members.** `GET /api/keys/chats/{id}/former` gives the public account keys, and the devices that signed, of those no longer
  in the chat whose sealed messages or reactions the caller can see. Only for checking them. It is a read of its own because it goes
  through the chat's history, and is needed only when a sender is not among the members.
- **Pins** may be kept about anyone who shares a one-to-one chat or group with the person, and stay writable for one already kept
  about. Replacing keys (section 6) holds the person's group locks too, counts group handovers among the keys that must not be left
  out, and tells every group's members.
- **Pages.** A read of a chat's keys gives at most 200 steps and 4 MiB of commits (at least one step), and `more` when there are
  further ones: the device asks again from the last it has.
- **Welcomes** are deleted `Encryption__WelcomeDays` (83) after their step, hourly. A device that missed one joins by itself from the
  group information.

**Sealed files (2026-12-26).** An upload says `sealed=true` and its kind, and is streamed to disk:
no name, type, shape or length is kept, and the size may be the kind's limit plus one 16-byte tag for each 64 KiB begun. A sealed
picture or video takes one sealed small version, stored unread. A sealed message names its sealed uploads, and its sealed words may be
1,200 bytes longer for each file a message may carry, for the list of their keys, names and shapes. The media list carries the messages
those files belong to, for a device to open. A sealed upload is never copied: a forward seals it again.

**What the page does (2026-12-25).** `e2e.js`, loaded only with encryption on, stands between the page and the server: the same
calls and live events, opened on the way in and sealed on the way out, so lists, quotes, pins and forwarding work on words as
before. A report of an encrypted message carries that message's key, with which the server opens it for the owner.
**The safety number (2026-12-25)** is SHA-512 over both people's ids and account public keys, in the ids' order, shown as twelve groups
of five digits in the chat's information. Pins and marks follow the person (E2E-60): one row for each other person, sealed
under the backup key, which the server keeps and replaces but cannot read (`/api/keys/pins`). Devices merge rows, never just take
them: each mark, unmark and approval counts up, the higher count wins, and earlier keys add up. A device reads them before it first
uses a pin, so a new one does not trust the server's key first. The server can still keep a new device from seeing any: it then
shows nobody verified. A start-over changes the backup key, so pins and marks begin again.
A message signed under a key that only the server says its sender had is shown as not checked (E2E-63). While a verified person's
new key waits, a bar above the message field shows the number with it, and nothing is sent until it is accepted, which takes the mark
away. A QR code for the number is not built.
**Search (2026-12-25)** reads the history back 100 messages at a time, newest first, opens each on the device and matches it as the
server's search does, stopping at 30 matches or when the field is closed. The server's search is not asked. A message that cannot be
opened is found by nothing; nothing opened is kept. Going to a result uses the same jump as before, which reaches 2,000 messages
back (MSG-29).
**Changes after sending (2026-12-26).** An edit seals the same files again beside the new words, under the next revision. A device
writes down the newest revision it has opened and shows no older one; it draws a sticker only when its code is on the list or a
custom one's, and no edit of or into a sticker (`Scripts/e2e/changes.ts`, `session.ts`). A reaction is the emoji filled out to 16
bytes, sealed under a key made for that person and message and signed by their device; only the six are shown
(`Scripts/e2e/reaction.ts`). Passing a file on from or into an encrypted chat is done by the device, which opens it and sends it up
again as a picked one is, as the server can copy only what it can read into a chat it can read (`Scripts/e2e/pass.ts`).
**A sealed file (the formats, 2026-12-26).** A blob is the file in 64 KiB chunks, each AES-256-GCM
under a key of that blob alone, with no header; the chunk's place and whether it is the last are its nonce, so one cut, moved or
added fails (`Scripts/e2e/blob.ts`). What opens a message's files travels inside its signed words as a second sealed list, under a
key made from the content key that the message's own key does not give, so a report opens the words and no file
(`Scripts/e2e/box.ts`; the reader drops what it does not know and cleans names, and holds each file to the format's own ceiling
(100 files, 256 MiB each) rather than the server's sending limits, which may be lowered later). A
message still waiting to be sent keeps its file keys in the browser's outbox, and goes only sealed. Both clients make the same
bytes: `tests/vectors/encrypted-files.json`.
**Pictures (2026-12-26).** The device makes one ready as the server does a
readable one: a still picture is drawn again on a canvas (turned upright, scaled, WebP or JPEG), a moving one keeps its frames with
everything else taken out, as the server takes it out (`Scripts/e2e/pictures.ts`, `strip.ts`, `tests/vectors/moving-pictures.json`).
A received one is fetched sealed, checked, opened, and refused if it is over
60 million pixels, 1,000 frames or 150 million pixels over all frames, then shown from a `blob:` address held in the page's memory only,
and let go when no message on the page holds it (`Scripts/e2e/files.ts`). The server cannot check any of this.
**Video, voice and files (2026-12-26).** A video is converted as in any chat, then an MP4 is cleaned on the device as the server
cleans one it can read, with the times it was made and changed zeroed too (`Scripts/e2e/mp4.ts`, `tests/vectors/mp4-location.json`).
A video in another container that was not converted is first copied into a new MP4 (SEC-30), and a picked AVIF, HEIC or TIFF the
device can read is drawn again as a JPEG, a HEIC by Gom's own decoder where the browser has none (MED-27, MED-30). One that cannot be cleaned is not sent: a video neither converted nor copied, an
MP4 the cleaning cannot walk, a file that says it is an MP4 video and cannot be read as one, and HEIC or TIFF photos that cannot
be read. Anything else is a file as it is
(`media.ts`); its still picture is drawn again small and sealed beside it. Nothing of a received video or file is fetched until it
is asked for; it is then opened whole, held in memory under a `blob:` address whose type comes from its first bytes alone (MP4,
a sound of the list, else bytes to save: `sniff.ts`), and played or saved from there (`Scripts/chat/sealedmedia.tsx`). It is let
go as a picture is, also when the person is no longer in the chat; a new page holds nothing.
The native Android app opens a message for its notification, and offers Reply on it, in a one-to-one chat, a group and a thread
(E2E-53).

## 8. What changes

- **Server:** tables for account keys, devices, key packages, MLS steps and group information, and wrapped backups; messages gain
  ciphertext, key number, device and signature, with an empty body; link requests are held in memory; answers to new-sign-in notices are kept. Search, previews and push words
  are left to earlier messages only.
- **Page:** the MLS library, loaded as a separate file, `e2e.js` (the main script is about 194 KB compressed against the build's limit
  of 195,000 bytes, `build.mjs` **[verified 2026-12-26, local build]**); keys in IndexedDB; drawing and scanning QR codes (`qr`);
  the camera (the content policy and `Permissions-Policy` already allow Gom's own pages); no `'wasm-unsafe-eval'`, since the library
  chosen is not WebAssembly (section 10); `/privacy` says what the server keeps.
- **Android:** the web view lets Gom's own pages use the camera (the app already has the permission, for calls; **built**, video only,
  Gom's origin only). Opening a message for its notification is left to the native app (section 9).
- **Later:** a QR code for the friend link and for invites.
- **Browser floor:** Gom supports Chrome and WebView 123, but Web Crypto's X25519 arrives in 133 and Ed25519 in 137
  **[verified: browser-compat-data]**. The library brings its own: see section 10.

## 9. Phases

| # | What | Done when | State, 2026-12-29 |
|---|---|---|---|
| 1 | this document | agreed | done |
| 2 | throwaway prototype: OpenMLS and ts-mls; QR scanning | **done 2026-12-06**: ts-mls chosen (section 10). Not yet measured on a real phone or in the app's own web view | done |
| 3 | device keys, backup and the recovery-key screen (**built 2026-12-23**); the new-sign-in notice; then linking by QR code (**built 2026-12-24**; no real camera or phone tried) | a new device gets back its keys by both ways; the server's database holds no usable key | built |
| 4 | encrypted one-to-one text, safety number, search on the device, notifications | two browsers talk; the database shows no words; a server-added device is refused | built, on the web and in the native app |
| 5 | files, voice, video, reactions, edits | the untrusted-content rules have tests | built, on the web and in the native app |
| 6 | groups | adds, removals and removed devices change the key | built, on the web and in the native app; not tried with several real devices |
| 7 | the Android app becomes a native app, the Linux app carries its own pages | both apps run without page code from the server | built, not yet published: the native app takes the released app’s place with that release |
| 8 | our own review, written as an attacker | its findings answered | not done |

Phases 3 to 8 are one release (H, 2026-12-06), whose number is chosen then (`docs/releases.md`: a minor if nobody must act, a major
if someone must). Threads are built after it. **Calls tied to chat keys are not in this release** (H, 2026-12-26).

**Merged before it is released (H, 2026-12-23).** Small pull requests go into `main` behind one server setting, off by default. Staging
turns it on; production stays off until the release, so a bug fix can still be released meanwhile.

- Off, the server refuses the new requests and pages show nothing new.
- Database changes run everywhere and only add, so they change nothing while it is off.
- Turning it on is one-way: the server does not start with it off once an encrypted message exists.
- It is removed after the release, since encryption has no switch.

**Phase 7** covers the Android and Linux apps (H, 2026-12-23); a browser always takes its pages from the server. The Android app
becomes a native Kotlin app (H, 2026-12-25), so only the Linux app carries pages. How it answers its own page requests from inside,
keeping sign-in and notifications, is tried in a throwaway build first **[open: not tried]**. The design then says how the server
keeps serving older app versions, since what is in an app changes only when it is updated (a Linux package may wait weeks).

Trust then rests on what builds and signs the apps: the repository, Google Play's signing and the package signing key.

**The review (H, 2026-12-23).** Nobody outside can review it, so we do: at least a tampered server adding a person or a device, a
removed member or device reading on, replayed and reordered steps, and hostile decrypted content. It will miss what an expert would
find, so the app and `/privacy` say it has not been independently reviewed.

## 10. The library, and what its youth costs (2026-12-06)

**Chosen (H): ts-mls 2.0.0**, pinned to that exact version (2.0.1 since 2026-12-24; its optional `@noble/curves` 2.5.1 peer is overridden to Gom's 2.5.2). Prototype results, all **[verified]** in Chrome 158, Firefox 159 and WebKit 27.2
with the strict content policy (no `eval`, no WebAssembly): a group of several members, add, remove, an update, a new device joining by
external commit, two devices sending at once, and content keys from the exporter. About 349 KB (104 KB compressed) with the
post-quantum suites; saved state 8 KB (30 KB with the hybrid key). OpenMLS has no official JavaScript package, its experiment is a
1.4 MB WebAssembly file needing `'wasm-unsafe-eval'`, and it could not process another member's step, so groups beyond two did not work.

- **Suite:** `MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519`, number 0x0010 (hybrid ML-KEM-768 with X25519), since 2026-12-25
  (H), so the Android app's library (OpenMLS) can share a chat with the web's: proved in Node with OpenMLS 0.10.0 before the switch.
  Messages and files are still sealed with AES-256-GCM under the content keys; the suite's own AEAD and hash went from AES-256 and
  SHA-512 to AES-128 and SHA-256. It needs no Web Crypto X25519 or Ed25519, so Chrome 123 works. Three short shims of ours over
  ts-mls (`Scripts/e2e/mls.ts`): the draft's number and its DeriveKeyPair input over ts-mls's private suite with the same
  algorithms, Ed25519 over `@noble/curves`, and key packages without extensions (OpenMLS refuses the random ones ts-mls adds).
- **Not final:** the number is from an IETF draft still on its way to an RFC (draft-ietf-mls-pq-ciphersuites, version 09, read
  2026-12-25: in IESG evaluation, no RFC number). A change there would mean another move (point 2). The signatures are Ed25519,
  which a quantum computer would break; only recorded traffic is protected.
- **Young:** one main maintainer, no audit, nine advisories in 2026 (two high: a removed member could read on, and old keys were kept),
  all fixed in 2.0.0, still the newest on 2026-12-23 **[stated by its advisories; code not re-read]**. Phase 8 does not replace an audit.

What this changes in the design:

1. **The suite is recorded with every encrypted chat** (a number beside its group), so a chat is never read with the wrong suite.
2. **A "move to the standard suite" operation is designed before it is needed.** A group cannot change suite; the move makes a new group
   under the new suite and carries the kept content keys over, so history stays readable. Members are told with a notice. Until the
   operation exists, no suite is changed. Set aside once (H, 2026-12-25) for the switch to 0x0010: production had encryption
   off, and staging's encrypted data was test data and is wiped.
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

**Calls [open; not in this release, H, 2026-12-26]:** one-to-one calls and rooms are peer to peer, encrypted in transit, and the server cannot hear them but carries
their set-up. Signing each call's fingerprint with the device key would stop it standing in the middle. Android's WebRTC library
says it turns post-quantum key exchange on by default **[stated in its release notes]**; no call has been measured.
