# Encryption slice 1 (keys and recovery) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With encryption switched on, each person makes their keys, saves a recovery key, and gets the keys back on another device by typing it. No message is encrypted yet.

**Architecture:** The server stores public keys, device records and an opaque wrapped backup, behind one setting. The browser makes every key; its crypto and storage live in a separate script (`keys.js`), and the screens are Preact in the main script.

**Tech Stack:** ASP.NET Core 10, EF Core 10, PostgreSQL 19; TypeScript, Preact; Web Crypto (AES-256-GCM, HKDF-SHA-256); `@noble/curves` 2.5.2 (Ed25519, since Chrome 123 lacks it in Web Crypto); IndexedDB.

**Spec:** `docs/encryption.md` (§3, §4, §6, §9).

## Global Constraints

- Setting `Encryption:Enabled` (`Encryption__Enabled`), default `false`. Off: key addresses answer 404 and pages show nothing.
- Recovery key: 64 characters, 320 bits, Crockford base32, shown as 16 groups of 4. No PIN.
- The server never receives the recovery key, the backup key or a private key.
- Database changes only add.
- Browser floor: Chrome 123, Firefox 125, Safari 17.5.
- UI text in Vietnamese and English (`Scripts/strings/`); code and docs in English.
- One branch and pull request per part, about 1,500 changed lines or fewer. No Claude attribution in commits.
- A test checks `docs/requirements.md`; its title or trait starts with the ID. Each new test is seen to fail by breaking the code.

## Review Focus

1. Two devices set up at once: the second gets `keys_exist` and is asked for the recovery key, never making a second account key (Task 7).
2. The network drops during setup: the same keys are sent again on return, not new ones (Task 7).
3. Browser storage cleared, or a private window: the person is asked for the recovery key, not set up afresh (Task 7).
4. A password manager saving the recovery key over the login password: it must be saved under a different username (Task 9, hand check).
5. Storage refused (IndexedDB unavailable): said in words; no endless recovery screen (Task 9).

## Requirement lines (need H's approval before Task 2)

Added under "THR — Planned"; `[planned]` is removed by the task that builds the line.

- E2E-12 With encryption off, the default, the server MUST refuse every key address and pages MUST show nothing about keys. (encryption.md §9)
- E2E-13 A member without keys MUST be shown the recovery-key screen on opening Chats and MUST NOT get past it until it is done. (H 2026-12-23)
- E2E-14 A device without its person's keys MUST ask for the recovery key; a wrong one MUST be said and change nothing; the right one MUST give the device the keys. (encryption.md §6)
- E2E-15 Signing out, or ending a device's session from Settings, MUST make that device's record unusable, and the device MUST wipe its keys. A session that runs out, a password change, a reset or a lock MUST NOT. (H 2026-12-23)
- E2E-16 A person who lost the recovery key MUST be able to start over with their password; the old account key, devices and backup MUST be gone. (H 2026-12-23)
- E2E-17 Settings MUST show when recovery was set up, check a typed key without changing anything, and make a new one after the password; the old key MUST then stop working. (encryption.md §6)
- E2E-18 The server MUST NOT be sent the recovery key, the backup key or a private key. (encryption.md §3)
- E2E-19 Deleting an account MUST remove its public keys, devices and backup. (encryption.md §7)

## Shared formats

- All binary values travel as standard base64.
- `recoveryKey = HKDF-SHA-256(ikm: 40 recovery bytes, salt: empty, info: "gom/recovery/v1") -> AES-256-GCM`
- `wrappedKey = nonce(12) || AES-GCM(recoveryKey, backupKey(32), aad: userId)`
- `data = nonce(12) || AES-GCM(backupKey, utf8(JSON {"v":1,"accountKey":b64,"contentKeys":[]}), aad: userId)`
- `certificate = Ed25519(accountSecret, utf8("gom/device/v1\n" + userId + "\n" + deviceId + "\n" + b64(devicePublicKey)))`
- The server stores these without checking them; checking is the devices' job (§4).

## Pull request 1: server

### Task 1: Requirement lines

**Files:** Modify `docs/requirements.md`.

- [ ] Add E2E-12 to E2E-19 as above, each starting `[planned]`.
- [ ] Run `node tools/check-requirements.mjs`. Expected: exit 0, E2E planned 19.
- [ ] Commit.

### Task 2: Setting and tables

**Files:**
- Create: `src/Gom.Web/Keys/EncryptionOptions.cs`, `src/Gom.Web/Data/Keys.cs`, migration `EncryptionKeys`
- Modify: `Data/GomDbContext.cs`, `Program.cs`, `Pages.cs` (`Limits`), `Scripts/limits.ts`, `appsettings.json`, `Dockerfile` (add `Keys/` to the bundle stage), `docs/configuration.md`
- Test: `tests/Gom.Tests/EncryptionSpecTests.cs`

**Interfaces — Produces:**
- `sealed class EncryptionOptions { bool Enabled }`
- `AccountKey { Guid UserId; byte[] PublicKey; DateTimeOffset CreatedAt }` → table `account_keys`, PK `user_id`
- `Device { Guid Id; Guid UserId; Guid? SessionId; byte[] PublicKey; byte[] Certificate; DateTimeOffset CreatedAt; DateTimeOffset? RemovedAt }` → `devices`; session FK `ON DELETE SET NULL`
- `KeyBackup { Guid UserId; byte[] WrappedKey; byte[] Data; int Version; DateTimeOffset UpdatedAt }` → `key_backups`, PK `user_id`
- Check constraints: public keys 32 bytes, certificate 64, wrapped key 60, data 28 to 1,048,576.
- `limits.encryption: boolean`

- [ ] Write the failing tests: `E2E-12: with encryption off a key address answers 404` (`GET /api/keys` by a member → `NotFound`; page's `data-limits` has `"encryption":false`); with a fixture whose `Settings` sets `Encryption:Enabled=true`, `data-limits` has `"encryption":true`.
- [ ] Run `dotnet test --filter Requirement=E2E-12`. Expected: the second fails.
- [ ] Implement; add the migration with `dotnet dotnet-ef migrations add EncryptionKeys --project src/Gom.Web`.
- [ ] Run again: PASS. Commit.

### Task 3: Key endpoints

**Files:** Create `src/Gom.Web/Keys/KeyEndpoints.cs`; modify `Program.cs` (`if (enabled) app.MapKeys();`); test `EncryptionSpecTests.cs`.

**Interfaces — Produces** (all for signed-in members):

| Call | Body | Answers |
|---|---|---|
| `GET /api/keys?device={guid}` | | `{accountKey?, backup?: {wrappedKey, data, version, updatedAt}, device: "known"\|"unbound"\|"removed"\|"unknown"}` |
| `PUT /api/keys` | `{accountKey, wrappedKey, data, device: {id, publicKey, certificate}}` | 204; same body again 204; else 409 `keys_exist` |
| `PUT /api/keys/devices/{id}` | `{accountKey, publicKey, certificate}` | 204 (adds, or binds to this session); 409 `device_removed`; 409 `no_keys`; 409 `keys_changed`; another person's id 404 |
| `PUT /api/keys/backup` | `{password, wrappedKey, data, version}` | 204 and version+1; 409 `backup_changed`; `wrong_password` |
| `POST /api/keys/reset` | `{password, accountKey, wrappedKey, data, device}` | 204, replacing all three; `wrong_password` |

A wrong size or bad base64 is 400 `invalid_keys` (an existing code). New codes `keys_exist`, `device_removed`, `no_keys`, `backup_changed` go in `Scripts/api.ts` `SERVER_CODE_LIST` and the strings. Password checks use `MyPassword.Check`. Setup and reset run in one transaction.

- [ ] Write the failing tests, each asserting status and what `GET /api/keys` then returns:
  - `E2E-14: a second device is given the backup as it was stored`
  - `E2E-14: a second setup is refused and the first keys stay` → `Conflict`, `keys_exist`
  - `E2E-16: starting over with the password replaces the keys and forgets the devices`; wrong password → unchanged
  - `E2E-17: a new recovery key needs the password and the current version`
  - `E2E-18: a setup body with a field the server does not know is refused` (e.g. `recoveryKey`) → `BadRequest`
  - a member cannot read or bind another member's device (marked `no requirement: ownership check`)
- [ ] Run: FAIL (404). Implement. Run: PASS. Commit.

### Task 4: Removal and deletion

**Files:** Modify `Auth/AuthEndpoints.cs` (`SignOut`, `EndSession`), `Auth/AccountDeletion.cs`; test `EncryptionSpecTests.cs`.

**Interfaces — Consumes:** `Device.SessionId`, `Device.RemovedAt`.

- [ ] Write the failing tests:
  - `E2E-15: signing out removes this device` → sign in again, `PUT /api/keys/devices/{id}` → `device_removed`
  - `E2E-15: ending another session removes its device`
  - `E2E-15: a password change does not remove the other devices` → `PUT` → 204
  - `E2E-19: deleting an account removes its keys` → no rows in the three tables
- [ ] Run: FAIL. Implement: set `removed_at` where `session_id` is the ended one, before revoking; delete the three tables' rows in `AccountDeletion`.
- [ ] Run `dotnet test --filter Requirement~E2E`: PASS. Commit, open the pull request.

## Pull request 2: keys in the browser

### Task 5: Recovery key

**Files:** Create `Scripts/keys/recovery.ts`; test `ScriptTests/keys-recovery.test.ts`.

**Interfaces — Produces:** `newRecoveryKey(random?: (n: number) => Uint8Array): string` (16 groups of 4, joined by `-`); `parseRecoveryKey(text: string): Uint8Array | null` (40 bytes).

- [ ] Write the failing tests (`E2E-3`): the result matches `^([0-9A-HJKMNP-TV-Z]{4}-){15}[0-9A-HJKMNP-TV-Z]{4}$`; parsing it returns the random bytes used; lower case, spaces and no dashes parse the same; `O` reads as `0`, `I` and `L` as `1`; 63 characters or a `U` → `null`.
- [ ] Run `npm test -- keys-recovery`: FAIL. Implement. PASS. Commit.

### Task 6: Wrapping and certificates

**Files:** Create `Scripts/keys/crypto.ts`; modify `package.json` (`@noble/curves` `2.5.2`, exact); test `ScriptTests/keys-crypto.test.ts`.

**Interfaces — Produces:**
- `newIdentity(): { accountSecret, accountPublic, deviceId, deviceSecret, devicePublic, backupKey }` (`Uint8Array`s, `deviceId` a UUID string)
- `certify(accountSecret, userId, deviceId, devicePublic): Uint8Array`, `certified(accountPublic, userId, deviceId, devicePublic, certificate): boolean`
- `seal(recovery: Uint8Array, userId, backupKey, accountSecret): Promise<{wrappedKey, data}>`
- `open(recovery, userId, {wrappedKey, data}): Promise<{backupKey, accountSecret} | null>`

- [ ] Write the failing tests (`E2E-14`): `open` of `seal` returns the same two keys; a wrong recovery key, another `userId`, or one flipped byte → `null`; `certified` is false when any of the four inputs changes.
- [ ] Add one test with a fixed recovery key, user id and stored bytes, written out, so a changed format fails it.
- [ ] Run: FAIL. Implement. PASS. Commit.

### Task 7: Storage, flow and the separate file

**Files:** Create `Scripts/keys/store.ts`, `Scripts/keys/index.ts`; modify `build.mjs` (entry and `FILES`: `wwwroot/js/keys.js`), `Assets.cs`/`wwwroot/pages/shell.html` (`data-keys-script`, as `data-video-script`), `Scripts/api.ts`; test `ScriptTests/keys-flow.test.ts`.

**Interfaces — Produces:**
- `store(idb): { load(userId), save(userId, identity, pending: boolean), wipe(userId) }`, database `gom-keys`
- `keyState(deps, userId): Promise<'ready' | 'setup' | 'enter' | 'unavailable'>`
- `beginSetup(deps, userId): Promise<{ recoveryKey: string; finish(): Promise<Result<void>> }>`
- `restore(deps, userId, typed: string): Promise<'done' | 'wrong' | Failure>`
- `startOver(deps, userId, password)`, `checkKey(deps, userId, typed)`, `replaceKey(deps, userId, password)`

`finish` saves the identity and the exact request body as pending, then `PUT /api/keys`, then marks it saved; a retry sends that stored body byte for byte and never shows a new recovery key (sealing again would differ, and be refused). A start that reads `unbound` joins the device before anything else. `keys_exist` wipes the pending one and yields `enter`. `device_removed` wipes and yields `enter`.

- [ ] Write the failing tests with a fake API and a fake store, one per Review Focus 1–3, plus `E2E-14` (a wrong key sends nothing) and `E2E-18` (no request body holds the recovery key, backup key or a secret, in any encoding used).
- [ ] Run: FAIL. Implement. PASS.
- [ ] Run `npm run build`: `keys.js` is written and `main.js` is not heavier than before. Commit, open the pull request.

## Pull request 3: screens

### Task 8: Previews

- [ ] HTML previews on the real `gom.css` of: save the key, type the last group, enter the key, start over, the Settings part. Phone and computer, light and dark. **Stop for H's approval.**

### Task 9: Setup and enter screens

**Files:** Create `Scripts/chat/keygate.tsx` (`createKeyGate(page)`), `Styles/` part; modify `Scripts/pages/chat.tsx`, `Scripts/main.ts`, strings, `build.mjs` (limit, if H approves); test `ScriptTests/keys-screens.test.tsx`, `ScriptTests/browser/`.

**Interfaces — Consumes:** Task 7's functions.

- [ ] Write the failing tests: `E2E-12` (off: no screen, `keys.js` not fetched); `E2E-13` (no dialog close, back or Escape gets past; a wrong last group stays; the right one finishes); `E2E-3` (Copy and Download give the key; the words "Gom will never ask for this key" are shown); `E2E-14` (wrong key said, right key shows the chat list); `E2E-16` (start over asks first, then the password).
- [ ] Run: FAIL. Implement. The password-manager form uses the username `<Gom ID> (khóa khôi phục)` and `autocomplete="new-password"`.
- [ ] Run tests and `npm run test:browser`: PASS. Check by hand in Chrome and Firefox that the saved login password is still there (Review Focus 4). Commit.

### Task 10: Sign-out and Settings

**Files:** Create `Scripts/settings/encryption.tsx`; modify `settings/sections.ts`, `Pages.cs` (the part's code), `settings/menu.tsx`, the sign-out handler; test `ScriptTests/keys-settings.test.tsx`.

- [ ] Write the failing tests: `E2E-15` (sign-out wipes this person's keys; a sign-out that fails does not); `E2E-17` (date shown; checking a key sends no change; a new key asks for the password); `E2E-12` (no menu row when off).
- [ ] Run: FAIL. Implement. PASS. Commit.

### Task 11: Docs

- [ ] Update `docs/architecture.md` (tables, the two journeys), `docs/decisions.md` (formats, one line), remove `[planned]` from the built lines.
- [ ] Run `dotnet test`, `npm test`, `npm run check`, `node tools/check-requirements.mjs`. Commit, open the pull request.

## After this slice

- QR linking and the new-sign-in notice (§5).
- **A now-and-then check** that the person can still find their recovery key, as Signal does with its PIN (H 2026-12-23). Its own line and preview.
- With the first encrypted message (§9 phase 4): the server refuses to start with the setting off.
- `/privacy` is rewritten with the release, not now.
