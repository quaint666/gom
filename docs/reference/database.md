# Database reference

PostgreSQL 19 through EF Core 10 and Npgsql. The model is `src/Gom.Web/Data/GomDbContext.cs`, the entities are beside it,
and the schema changes are in `src/Gom.Web/Migrations/`. This file describes the schema those migrations make, as of 4.1.0.
When the two disagree, the migrations are right.

To see the exact schema, apply the migrations to an empty database and dump it:

```bash
export ConnectionStrings__Default="Host=…;Database=<empty database>;Username=…;Password=…"
dotnet tool restore && dotnet dotnet-ef database update --project src/Gom.Web
pg_dump --schema-only <empty database>
```

## Conventions

- Names are `snake_case` in the database, whatever the C# property is called.
- Ids are `uuid`. Message, call and room ids are UUIDv7, so they sort by time.
- Times are `timestamp with time zone`. The application writes them from `TimeProvider`.
- Enums are stored as text with a `CHECK` listing the values, so a row reads in a plain query. The list comes from the same
  C# constants the code uses.
- There are no triggers and no stored procedures. Every rule is a constraint, an index or application code.
- The connection pool is capped at 30 unless the connection string names a size, and GSS encryption is turned off
  whatever it says (`Data/ConnectionSettings.cs`).
- Two extensions: `unaccent` and `pg_trgm`. `gom_unaccent(text)` is an immutable wrapper, so an index can be built on it.
- Foreign keys are `ON DELETE RESTRICT` unless a row has no meaning without its parent. Deleting goes from the leaves
  inward, in code (`Uploads/MessageTrim.cs`, `Social/GroupPurge.cs`).

## The core, drawn

Only the relations that matter for the chat itself; every table is listed below.

```mermaid
erDiagram
    users ||--o{ sessions : "signs in with"
    users ||--o{ conversation_members : "is in"
    conversations ||--o{ conversation_members : has
    conversations ||--o{ conversations : "threads (parent_id)"
    conversations ||--o{ messages : holds
    conversations ||--o{ message_events : "ordered by seq"
    users ||--o{ messages : sends
    messages ||--o{ message_events : "changed by"
    messages ||--o{ attachments : carries
    messages ||--o{ message_reactions : gets
    messages ||--o{ message_pins : "pinned as"
    messages ||--o{ message_hides : "hidden by"
    sessions ||--o| push_subscriptions : "browser notifications"
    sessions ||--o| fcm_devices : "app notifications"
    conversations ||--o| chat_keys : "MLS group"
    chat_keys ||--o{ key_steps : "one per number"
    users ||--o{ devices : "holds keys on"
    users ||--o| account_keys : "public key"
```

## Tables

### People and sign-in

| Table | Key | What a row is |
|---|---|---|
| `users` | `id`; unique `gom_id` | An account. `gom_id` matches `^[a-z0-9_]{3,20}$`. A partial unique index allows one owner. |
| `sessions` | `id`; unique `token_hash` | A signed-in device. Holds SHA-256 of the cookie token, never the token. |
| `known_devices` | `(user_id, token_hash)` | A browser that has signed this person in, for the sign-in limits. |
| `sign_in_counts` | `(gom_id, device)` | Wrong tries in a row. `device` is `''` for all unknown devices together. |
| `one_time_links` | `id`; unique `token_hash` | An invite (`max_uses`, `uses`, optional `group_id`) or a password reset (`target_user_id`). |
| `invite_uses` | `(link_id, user_id)` | Who joined through which invite. |
| `account_notices` | `id` | A card the person must see about their own account. No key to `sessions`: it outlives them. |
| `site_settings` | `id = 1` | The owner's switches, one row. |

Account states are columns of `users`: `requested_at` (a request to join, not yet a member), `refused_at`, `disabled_at`
(locked), `deleted_at` (deleted; a `CHECK` requires it to be disabled and not the owner). A deleted account keeps its row,
emptied, so its messages still have a sender and the `gom_id` is never reused. Queries use `Unlocked()` (not
locked) and `Usable()` (not locked and not a request) from `Data/UserQueries.cs` rather than writing these conditions out.

### Friends and conversations

| Table | Key | What a row is |
|---|---|---|
| `friendships` | `(user_low, user_high)` | One row for a pair, `user_low < user_high`, `status` `pending` or `accepted`. |
| `blocks` | `(blocker_id, blocked_id)` | A block in one direction. |
| `conversations` | `id` | `kind`: `direct`, `group`, `thread`, `announce`. Holds the message counter `last_seq`. |
| `conversation_members` | `(conversation_id, user_id)` | Membership and everything personal about a chat. |
| `join_requests` | `(conversation_id, user_id)` | A wish to add someone to a group that needs approval. |
| `group_bans` | `(conversation_id, user_id)` | Removed and not to be added back. |

`conversations` rules: `direct_key` (`"low:high"` of the two ids) is set exactly for `direct` and is unique, so a pair has
at most one chat; `parent_id` is set exactly for `thread`; a partial unique index allows one `announce`. `closed_at` marks a
disbanded group whose contents are still being purged.

`conversation_members` rules: `role` is `member`, `deputy` or `leader`, with at most one leader per conversation (partial
unique index). A member sees messages with `seq` greater than the larger of `joined_seq` (when they joined) and
`cleared_seq` (when they deleted the chat for themself). `last_read_seq` and `delivered_seq` are one number each, however
many messages they cover. Mute, pin, hide, own colours and "marked unread" are columns here and affect only that person.

### Messages

| Table | Key | What a row is |
|---|---|---|
| `messages` | `id` | The current state of one message. |
| `message_events` | `(conversation_id, seq)` | The ordered stream clients follow: `created`, `updated`, `deleted`. |
| `message_reactions` | `(message_id, user_id)` | One readable reaction each. |
| `sealed_reactions` | `(message_id, user_id)` | One encrypted reaction each. |
| `message_pins` | `(conversation_id, message_id)` | Pinned for everyone. |
| `message_hides` | `(user_id, message_id)` | "Delete for me". |
| `attachments` | `id` | An uploaded picture, video or file; `message_id` is null until a send takes it. |

`messages` constraints worth knowing:

- unique `(conversation_id, seq)`: order inside a conversation;
- unique `(sender_id, client_id)`: a retried send cannot make a second message;
- unique `(id, conversation_id)`: the target of composite foreign keys, so a pin or an attachment can only point at a
  message of its own conversation;
- an encrypted message has `ciphertext` and `signature` together, an empty `body`, and `key_number` with `device_id`;
- a `notice` (a line such as "A added B") has a target person exactly when it is `added` or `removed`;
- `reply_to_id` is deliberately **not** a foreign key: the owner may trim the answered message and keep the answer.

Indexes beyond keys: a GIN trigram index on `gom_unaccent(body)` for search, and a partial index on `expires_at` for
disappearing messages.

### Calls and audio rooms

| Table | Key | What a row is |
|---|---|---|
| `calls` | `id`; unique `(caller_id, client_id)` | One call: state `ringing`, `active`, `ended`, and an outcome exactly when ended. |
| `call_parties` | `user_id` | Someone in an unfinished call. The key is the person, so nobody is in two. |
| `audio_rooms` | `id` | A room of a group. |
| `room_parties` | `user_id` | Someone in a room. Again one row a person. |

Offers and answers (which contain network addresses) are never stored; they live in memory (`Chat/CallRelay.cs`).

### Notifications

`push_subscriptions` (browsers) and `fcm_devices` (Android apps). Each belongs to one session, unique per session and per
endpoint or token, and is deleted with it (`ON DELETE CASCADE`). `level` is `words`, `name` or `nothing`.

### Stickers, reports, moderation

`sticker_packs`, `custom_stickers` (unique `(pack_id, position)`), `sticker_pack_saved`, `sticker_pack_hidden`.
`reports` holds a copy of what was reported and has no foreign keys, so it outlives what it is about.
`moderation_actions` records who did what to whose things, without words, and has no foreign keys for the same reason.
`contact_messages` holds the privacy page's form.

### Encryption

Every byte column here is opaque to the server, which checks only lengths and ownership (`docs/encryption.md`).

| Table | What a row is |
|---|---|
| `account_keys`, `retired_account_keys` | A person's public account key, and earlier ones kept for verification. |
| `devices` | A browser or app holding the keys: public key, certificate, MLS key package. |
| `key_backups` | The person's keys, sealed under their recovery key. |
| `content_keys` | One chat key sealed into the person's own backup. Added, never changed. |
| `key_handovers`, `group_handovers` | A chat key another member's device sealed to someone who had no way to it. |
| `kept_pins` | What a person's devices remember about others' keys. |
| `chat_keys`, `key_steps` | A chat's MLS group as far as the server holds it: the steps, in one order. |

## Invariants and how they are kept

**Message numbering.** A send takes the next number with `UPDATE conversations SET last_seq = last_seq + 1 … RETURNING`
in the same transaction that inserts the message and its event. The update locks the conversation row, so concurrent sends
queue and numbers follow commit order. If the send then fails, the rollback returns the number.

**Idempotent sends.** The client chooses `client_id`. A repeat is looked up first; if two copies race, the unique index
rejects one, which rolls back its counter bump and answers with the winner.

**Acknowledge after commit.** The HTTP answer, live frames and notifications all follow `COMMIT`.

**Locks** (`Data/Locks.cs`). Limits that count rows take a lock before counting: the person's row, the conversation's row,
a sticker pack's row, or a named advisory lock. Person locks use `FOR NO KEY UPDATE`, so rows that reference the person can
still be inserted.

**What no constraint can say** is checked at start and daily (`Data/Consistency.cs`): no message or event numbered past a
conversation's counter, nobody has read or been sent past it, a direct chat has two people, an open group has exactly one
leader. A violation is logged, never repaired.

## Migrations

One migration per change, applied by a separate bundle before the server starts (`docs/operations.md`). A deployed change
must leave the previous server working against the new schema, so a rollback is safe (`docs/requirements.md`, OPS-10):
new columns have database defaults, and nothing the old version writes to is dropped in the same release.
