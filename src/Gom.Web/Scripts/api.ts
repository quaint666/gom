import type { Crop } from './crop.js';
import type { DeviceSubscription } from './push.js';
import { isRecoveryKeyAsWritten } from './keys/recovery.js';
import { isBundled } from './bundled.js';
import { limits } from './limits.js';
import { language, say, type Language } from './say.js';
import type { FileRef } from './e2e/box.js';
/** The error codes the server sends, each once. A code missing here would reach the page as 'unknown' and lose its own words. */
const SERVER_CODE_LIST = [
  'invalid_credentials', 'too_many_attempts', 'invalid_link', 'id_taken', 'invalid_gom_id', 'password_too_short',
  'password_too_long', 'password_too_common', 'password_has_name', 'password_short_for_two_step_off', 'password_too_short_two_step', 'sign_in_closed', 'invalid_display_name', 'missing_fields', 'bad_origin', 'wrong_password', 'cannot_disable_owner',
  'terms_required', 'invalid_report', 'report_limit', 'confirm_mismatch', 'owner_cannot_delete', 'account_deleted', 'group_not_empty', 'invalid_trim', 'trim_not_confirmed',
  'user_not_found', 'cannot_add_self', 'already_friends', 'you_blocked_them', 'too_many_friend_requests', 'not_friends', 'cannot_chat_self',
  'empty_message', 'message_too_long', 'invalid_message', 'too_many_messages', 'invalid_client_id', 'client_id_reused', 'invalid_seq',
  'owner_only', 'invalid_title', 'no_members', 'group_too_big', 'already_member', 'group_full', 'not_a_group', 'not_your_message',
  'not_allowed', 'leader_must_hand_over', 'invalid_role', 'invalid_member', 'use_leave', 'invalid_reply', 'invalid_query',
  'pin_limit', 'invalid_reaction', 'banned', 'already_requested', 'invalid_setting',
  'invalid_invite', 'too_large', 'picture_too_large', 'sticker_too_large', 'animated_too_large', 'animated_avatar_too_large', 'invalid_crop', 'animated_cover', 'invalid_about', 'video_too_large', 'image_dimensions', 'invalid_image', 'busy', 'too_many_uploads', 'daily_upload_limit', 'empty_upload', 'location_stays', 'invalid_attachment', 'too_many_attachments',
  'invalid_endpoint', 'invalid_keys', 'invalid_level', 'not_editable', 'invalid_sticker', 'invalid_mute', 'invalid_kind',
  'invalid_note', 'sign_up_closed', 'sign_up_full', 'pending_approval', 'not_a_request', 'invalid_language', 'invalid_palette', 'invalid_pattern',
  'update_required', 'app_update_required', 'invalid_contact', 'contact_full', 'pack_full', 'too_many_packs',
  'cannot_take_calls', 'in_call', 'call_waiting', 'too_many_calls', 'call_ended', 'call_answered', 'not_in_call', 'invalid_call', 'invalid_sdp', 'no_video', 'screen_taken', 'no_screen',
  'unsupported_version', 'code_required', 'invalid_code', 'two_step_on', 'two_step_off', 'two_step_required', 'invalid_key_data', 'keys_exist', 'no_keys', 'keys_changed', 'keys_behind', 'device_removed', 'backup_changed', 'link_gone', 'keys_stale', 'chat_encrypted', 'step_taken', 'revision_taken', 'server',
  'invalid_name', 'invalid_root', 'not_on_a_thread', 'thread_closed', 'too_many_threads', 'room_full', 'room_not_empty', 'not_in_room',
] as const;

/** A server's code, or what the page says when there is none: no session, refused, no network, a server fault, anything else. */
export type ErrorCode = (typeof SERVER_CODE_LIST)[number] | 'unauthorized' | 'forbidden' | 'network' | 'unknown'
  /** The page's own: a recovery key where a password belongs, so nothing was sent. */
  | 'recovery_key'
  /** The page's own: nothing is sealed, as a key or a device does not check out (E2E-45). */
  | 'chat_blocked'
  /** The page's own: a video over the limit that this device could not make smaller. */
  | 'video_cannot_shrink';

const SERVER_CODES: ReadonlySet<string> = new Set<string>(SERVER_CODE_LIST);

export interface Failure { ok: false; status: number; error: ErrorCode; retryAfter?: number; id?: string;
  /** Set when the person signed this device out from another one (ACC-31): whose session it was. */
  endedByYou?: string }
export type Result<T> = { ok: true; data: T } | Failure;

/** `avatar` is the id of the profile picture (at /api/avatars/{avatar}); none means the initials. `cover` likewise (/api/covers/{cover}). */
/** `standing`: a member, or someone who asked to join and is waiting ("pending") or was refused. */
export type Standing = 'member' | 'pending' | 'refused';
export interface User { id: string; gomId: string; displayName: string; isOwner: boolean; readReceipts?: boolean; avatar?: string | null; cover?: string | null; about?: string | null; standing?: Standing; language?: Language; palette?: string; pattern?: string; appCalls?: boolean; twoStep?: boolean; signInClosed?: boolean; termsNeeded?: boolean }
/** Someone asking to join, as the owner sees them. */
/** One of the owner's packs: in every picker, or only for the chosen people (Gom IDs) and conversations (sent to the owner only). */
/** A sticker pack in your picker (Chat/StickerPacks.cs): one you made (`mine`), one you saved, or a standard one of the owner's (`hidden` when you hid it). `maker` is null for the owner's first ones. */
export interface CustomPack { id: string; name: string; standard: boolean; mine: boolean; saved: boolean; hidden: boolean; maker: string | null; stickers: { id: string; code: string }[] }
/** A pack as the owner sees it: with its maker, and no word of who saved or sent it. */
export interface OwnerPack { id: string; name: string; standard: boolean; maker: string | null; makerGomId: string | null; count: number; stickers: { id: string; code: string }[] }
/** A pack found from a message that sent one of its stickers. */
export interface FoundPack { id: string; name: string; standard: boolean; maker: string | null; mine: boolean; saved: boolean; stickers: { id: string; code: string }[] }
export interface TwoStepKey { key: string; uri: string; qr: string }
export interface JoinRequest { gomId: string; displayName: string; note: string; requestedAt: string; refused: boolean }
/** A message to the owner from the privacy page's form. */
export interface ContactMessage { id: string; body: string; replyTo: string | null; createdAt: string }
export interface SignUpBody { gomId: string; password: string; displayName: string; note: string; acceptTerms: boolean; acceptTransfer: boolean; termsVersion: string }
/** A new backup code, shown once. */
/** Something that happened to the person's own account, shown until answered. `device` is the new one's, for a sign-in. */
export interface AccountNotice { id: string; kind: 'sign_in' | 'password_changed' | 'password_reset' | 'two_step_on' | 'two_step_off' | 'reset_link' | 'encryption_device' | 'keys_replaced' | 'recovery_key_changed'; device: string; at: string }
export interface NewBackupCode { backupCode: string }
export interface SessionInfo { id: string; deviceLabel: string; createdAt: string; lastSeenAt: string; current: boolean }
/** A link the owner gives out. It works for `maxUses` people (any number when null) until it expires or is revoked. */
export interface Invite {
  id: string; createdAt: string; expiresAt: string; uses: number; maxUses: number | null;
  status: 'active' | 'full' | 'revoked' | 'expired'; members: { gomId: string; displayName: string; usedAt: string }[];
  /** The group whoever joins is added to; null for none (or a group that is gone). */
  group?: { id: string; title: string | null } | null;
}
/** What a report is about, as the button that opens the sheet knows it. `canBlock`: a friend, so "also block" may be offered. */
export interface ReportTarget { name: string; conversationId?: string; messageId?: string; userId?: string; canBlock: boolean; sealed?: unknown }
export interface ReportRequest { conversationId?: string; messageId?: string; userId?: string; note?: string; block?: boolean;
  /** For an encrypted message: the key that opens it and no other. */
  messageKey?: string }
export interface ReportLine { sender: string; at: string; body: string; sticker: boolean; pictures: number; videos: number; files: number; reported: boolean;
  /** An encrypted message that was not the reported one: the server cannot read it. */
  encrypted?: boolean }
export interface OwnerReport {
  id: string; createdAt: string; kind: 'message' | 'person' | 'group'; note: string | null; group: string | null;
  reporter: { gomId: string; displayName: string }; about: { gomId: string; displayName: string; isOwner: boolean; locked: boolean } | null;
  canRemove: boolean; lines: ReportLine[];
}
export interface Member { gomId: string; displayName: string; isOwner: boolean; disabled: boolean; deleted?: boolean; createdAt: string }
/** A count of pictures or files and the bytes they take. */
export interface Totals { count: number; bytes: number }
/** One group in the storage view; `members` 0 is a group nobody is in, which the owner may delete. */
export interface GroupUse { id: string; title: string | null; members: number; messages: number; files: number; bytes: number }
export interface PersonUse { gomId: string; displayName: string; deleted: boolean; files: number; bytes: number }
/** What Gom keeps, for the owner. One-to-one chats are counted together; disk and folder are missing when uploads are off. */
export interface Storage {
  disk: { total: number; free: number } | null; database: number; uploadsFolder: number | null; pictures: Totals; videos: Totals; files: Totals;
  direct: { conversations: number; messages: number; files: number; bytes: number }; groups: GroupUse[]; people: PersonUse[];
}
/**
 * What to trim: sent before `before`; `kind` 'all', 'image', 'video' or 'file'; `where` 'all', 'direct' (every one-to-one chat) or a
 * group's id. 'all' leaves the announcement channel alone unless `announcements` is set.
 */
export interface TrimRule { before: string; kind: 'all' | 'image' | 'video' | 'file'; where: string; announcements: boolean; minBytes: number | null }
export type MessageTrimRule = Pick<TrimRule, 'before' | 'where' | 'announcements'>;
/** What a trim would remove (a preview) or removed. */
export interface TrimResult { pictures: Totals; videos: Totals; files: Totals; conversations: number; before: string }
/** What a message trim would remove or removed: the messages people wrote, and the pictures and files they carried. */
export interface MessageTrimResult extends TrimResult { messages: number }
export interface Issued { id?: string; token: string; path: string; expiresAt: string }
export interface JoinBody { gomId: string; password: string; displayName: string; acceptTerms: boolean; acceptTransfer: boolean; termsVersion: string }

/** `id` is what their page (`person`) is opened by; the friends list carries it. */
export interface Blocked { id: string; displayName: string }
export interface Person { gomId: string; displayName: string; avatar?: string | null; id?: string }
/** Someone waiting for your answer carries the id their card is opened by (`person`). */
/** `quiet`: asked again within the hour of being told, so nothing announces it (FRD-18). */
export interface FriendRequest extends Person { id: string; createdAt: string; quiet?: boolean }
export interface FriendLists { friends: Person[]; incoming: FriendRequest[]; outgoing: FriendRequest[] }
/** Who wrote a message: a name and an opaque id. The Gom ID is shown to friends only, so it is not here. */
export interface Sender { id: string; displayName: string }
/** One emoji on a message and the members who chose it. */
export interface Reaction { emoji: string; users: Sender[] }
/** The quote above an answer. With no sender and no snippet, the quoted message is not there for this reader. A quoted sticker comes as its code. */
export interface Reply { id: string; sender: Sender | null; snippet: string | null; sticker?: string | null; attachment?: Attachment['kind'] | null;
  /** For an encrypted message, which has no `snippet`: what is needed to open it. */
  clientId?: string | null; sealed?: Sealed | null }
/** An encrypted message as it was sent; the bytes in base64. `device` sent and signed it. */
export interface Sealed { keyNumber: number; device: string; ciphertext: string; signature: string;
  /** The message it answers, which the signature covers (also where the quote itself is not given). */
  replyTo?: string | null;
  /** How many times it was edited; the signature covers it. */
  revision?: number }
/** One person's reaction in an encrypted chat: which emoji is sealed and signed on their device. */
export interface SealedReaction { user: Sender; keyNumber: number; device: string; sealed: string; signature: string }
/** An edit's new words, and a reaction, as they are sent sealed. */
export interface SealedWords { keyNumber: number; ciphertext: string; signature: string; revision: number }
export interface SealedEmoji { keyNumber: number; sealed: string; signature: string }
/** A chat's keys as the server holds them (docs/encryption.md §4); the bytes in base64. */
export interface ServerChatKeys {
  suite: number | null; number: number; groupInfo: string | null;
  steps: { number: number; commit: string | null; restart?: boolean }[];
  /** The newest start again of the chat's keys, and the device that made it. */
  restart?: { number: number; device: string } | null;
  welcome?: { number: number; welcome: string | null } | null;
  people: { id: string; accountKey: string | null; retiredKeys: { publicKey: string }[]; devices: { id: string; publicKey: string; certificate: string; live: boolean; keyPackage?: string | null; wanted?: boolean }[] }[];
  /** A group's: the first key number this member is given steps from, and whether a step is needed before anything is sealed. */
  from?: number; stale?: boolean;
  /** When the newest step was made. */
  stepAt?: string | null;
}
export interface FormerPerson {
  id: string; accountKey: string | null; retiredKeys: { publicKey: string }[]; devices: { id: string; publicKey: string; certificate: string }[];
}
/** Who an encrypted message mentions, told beside it since the server cannot read the words (MSG-23). */
export interface Mentioned { mentions?: string[]; mentionsAll?: boolean }
/**
 * A picture or a file in a message. Fetch it at /api/attachments/{id}; a picture also has a small version at /api/attachments/{id}/thumb.
 * `removed`: the owner trimmed it; only a placeholder is shown, and it cannot be opened, saved or forwarded.
 */
/** `durationMs`: how long a video plays. A video's `/thumb` is its still picture, when its sender's browser made one. */
export interface Attachment { id: string; kind: 'image' | 'video' | 'file'; name: string; size: number; width: number | null; height: number | null; removed?: boolean; animated?: boolean; durationMs?: number | null; audio?: boolean }
/** A file as the page holds it. `sealed` is never the server's: what opens a file of an encrypted chat (e2e/box.ts), kept with a message still waiting to be sent; null when its message does not say, so it cannot be opened. */
export interface HeldAttachment extends Attachment { sealed?: FileRef | null }
/** A picture, video or file of a conversation, with the message it came in: who sent it and its words (the viewer shows them under the picture). */
export interface MediaMessage { id: string; clientId: string; sealed: Sealed }
export interface MediaItem { attachment: Attachment; messageId: string; seq: number; createdAt: string; sender: Sender; body: string }
/**
 * A line in a thread that says what happened (who was added or taken out, who left, a new name; or, in any conversation, that the
 * owner trimmed pictures and files, or messages, sent before `before`): not something anyone wrote.
 */
/** A voice call's line: who called, how it ended, when it began, and how long it lasted once answered. */
/** The servers a device's call connection may use: `relay` false means a direct connection only; `seconds` is how long the login lasts;
 * `video` whether the call may carry a picture, `screen` whether it may carry a shared screen too. */
export interface CallServers { iceServers: RTCIceServer[]; relay: boolean; seconds: number; video: boolean; screen: boolean }
/** A call as one of its two people sees it; `offer` and `answer` only reach the devices that need them. */
export interface CallInfo {
  id: string; conversationId: string; state: 'ringing' | 'active' | 'ended'; outcome: CallLine['outcome'] | null; callerId: string; calleeId: string;
  caller: { id: string; displayName: string }; offer: string | null; answer: string | null; ringSeconds: number; aliveSeconds: number;
  /** A camera has been on; their camera is on now. */
  video: boolean; peerCamera: boolean; peerScreen: boolean;
  /** The other side's newest mid-call offer or answer, for a device that missed its frame. */
  sdp?: { type: 'offer' | 'answer'; sdp: string; rev: number } | null;
}
export interface CallLine { callerId: string; outcome: 'completed' | 'missed' | 'declined' | 'busy' | 'failed'; startedAt: string; seconds: number; video: boolean }
export interface Notice { type: 'added' | 'removed' | 'left' | 'renamed' | 'filesTrimmed' | 'messagesTrimmed' | 'restyled' | 'call' | 'disappearing' | 'pictured' | 'talk'; target?: Sender | null; title?: string | null; before?: string | null; call?: CallLine | null; seconds?: number | null }
/** What an on-device search has found, and how far back it has looked: the oldest message read; null: the whole chat. */
export interface SearchSoFar { results: ChatMessage[]; reached: string | null }
export interface ChatMessage { id: string; seq: number; conversationId: string; clientId: string; sender: Sender; body: string; createdAt: string; deleted?: boolean; removed?: boolean; reply?: Reply | null; reactions?: Reaction[] | null; editedAt?: string | null; attachments?: Attachment[] | null; notice?: Notice | null;
  /** Set when the message is one sticker (its code): then it has no words and no files. */
  sticker?: string | null;
  /** Disappearing messages: when it is deleted for good (fixed when it was sent); absent or null: kept. */
  expiresAt?: string | null;
  /** The members it names (ids), and whether it says "@all"; the words carry "@" and each one's name. Absent: none. */
  mentions?: string[] | null; mentionsAll?: boolean;
  /** Encrypted: then `body` is empty. */
  sealed?: Sealed | null;
  /** The reactions of an encrypted chat, one for each person who reacted; `reactions` holds only readable ones. */
  sealedReactions?: SealedReaction[] | null }
/** One step of a conversation's stream, as the server sends it (live or in a sync page). */
export interface ChatEvent { seq: number; kind: 'created' | 'deleted' | 'updated'; message: ChatMessage }
/** `attachment` is what the last message carries (its first one), so the list can say "Hình ảnh" when there are no words. */
export interface LastMessage { seq: number; body: string; createdAt: string; sender: Sender; deleted?: boolean; removed?: boolean; attachment?: 'image' | 'video' | 'file' | null; sticker?: string | null; call?: CallLine | null; clientId?: string | null; sealed?: Sealed | null }
/** How much a notification on this device says: who and where, or only "Tin nhắn mới". */
export type PushLevel = 'words' | 'name' | 'nothing';
export interface PushState { key: string; subscribed: boolean; level: PushLevel }
export interface Conversation {
  /** Unread in the group's threads you wrote in or are named in. */
  threadUnread?: number;
  /** A group's threads, by id, so that a thread's address or message is known to be that group's. */
  threads?: string[];
  /** Set by the page on a thread it shows as a conversation of its own. */
  thread?: { group: string; closed: boolean; startedBy: string };
  /** `peer.gomId` is there only while you are friends (the chat stays after an unfriend or a block; their ID does not). */
  id: string; kind: 'direct' | 'group' | 'announce'; title: string | null; peer: (Omit<Person, 'gomId'> & { gomId: string | null; id: string; deleted?: boolean }) | null; lastSeq: number; lastReadSeq: number;
  /** How far your devices have said they have it. */
  deliveredSeq?: number;
  unread: number; lastMessage: LastMessage | null; memberCount?: number; joinApproval?: boolean;
  /** Someone wrote your name (or "@all") in what you have not read; the first such message is `firstMentionId` (`firstMentionSeq`). */
  mentioned?: boolean; firstMentionSeq?: number | null; firstMentionId?: string | null;
  /** Your place in a group; null for a 1:1 chat. */
  role?: 'leader' | 'deputy' | 'member' | null;
  /** A group's picture (a 1:1 chat shows `peer.avatar`); null: its initials. */
  avatar?: string | null;
  /** Its own colour and background, the same for everyone in it; null (or absent): each person's own. */
  palette?: string | null; pattern?: string | null;
  /** Your own colour and background for it, for you alone (it wins over the shared one), and whether its words are hidden in your list. */
  myPalette?: string | null; myPattern?: string | null; wordsHidden?: boolean;
  /** Muted, until turned back on or, with `mutedUntil`, until then (the list says so only while that is ahead). */
  muted?: boolean; mutedUntil?: string | null;
  /** Your own handling of it in your list: pinned to the top, and marked unread to come back to (your read position does not move). */
  pinned?: boolean; markedUnread?: boolean;
  /** Hidden by you until something new is said: listed so a search can find it, and left out of view. */
  hidden?: boolean;
  /** Disappearing messages: how long a message sent now lasts, in seconds (one of the limits' `disappearChoices`); null: for good. */
  disappearSeconds?: number | null;
}
/**
 * Someone's card, as you may see it: their Gom ID only if you are friends, where a friend request between you stands, and the groups
 * you are both in (most recently active first).
 */
export interface PersonCard {
  id: string; displayName: string; avatar?: string | null; cover?: string | null; about?: string | null; gomId: string | null; friend: 'none' | 'sent' | 'received' | 'friends';
  commonGroups: { id: string; title: string | null; memberCount: number }[];
  /** The account was deleted: nothing can be asked of it any more. */
  deleted?: boolean;
  /** You blocked them: the card offers to unblock. */
  blocked?: boolean;
}
/** Someone a member wants to add to a group that asks for approval, and who asked. */
export interface JoinRequestRow { id: string; displayName: string; by: Sender; createdAt: string }
/** Someone who may not be added back to a group. */
export interface BanRow { id: string; displayName: string; createdAt: string }
/** A member of a group. The Gom ID is there only for you and your friends. */
export interface GroupMember {
  id: string; displayName: string; avatar?: string | null; isMe: boolean; isFriend: boolean; gomId: string | null; request: 'none' | 'sent' | 'received';
  role: 'leader' | 'deputy' | 'member';
}

/** A thread beside a group's main chat, as the group's list gives it. */
/** Someone in an audio room, as the list of rooms shows them. */
export interface RoomPerson { id: string; displayName: string; avatar?: string | null; muted: boolean }
export interface AudioRoom { id: string; name: string; createdBy: string; sharing: string | null; people: RoomPerson[] }
/** Someone already inside the room being joined. `relayOnly`: either has blocked the other; `youBlocked`: you blocked them (THR-9). */
export interface RoomPeer extends RoomPerson { relayOnly: boolean; youBlocked: boolean }
export interface RoomJoin { people: RoomPeer[]; sharing: string | null; iceServers: RTCIceServer[]; relay: boolean; seconds: number; aliveSeconds: number }

export interface GroupThread {
  id: string; name: string; rootMessageId: string | null; startedBy: string; lastSeq: number; lastReadSeq: number;
  /** Messages in it you may see, and of those the unread. */
  replies: number; unread: number;
  /** You wrote in it or were named there. */
  followed: boolean;
  closed: boolean; lastMessageAt: string | null;
  lastMessage: LastMessage | null;
}

export interface Api {
  threads(group: string): Promise<Result<{ threads: GroupThread[] }>>;
  startThread(group: string, name: string, rootMessageId?: string): Promise<Result<{ id: string }>>;
  /** Makes a thread read-only, or writable again. */
  closeThread(thread: string, closed: boolean): Promise<Result<void>>;
  rooms(group: string): Promise<Result<{ rooms: AudioRoom[] }>>;
  makeRoom(group: string, name: string): Promise<Result<{ id: string }>>;
  renameRoom(room: string, name: string): Promise<Result<void>>;
  deleteRoom(room: string): Promise<Result<void>>;
  joinRoom(room: string): Promise<Result<RoomJoin>>;
  leaveRoom(room: string, leaving?: boolean): Promise<Result<void>>;
  roomAlive(room: string): Promise<Result<void>>;
  roomRelay(room: string): Promise<Result<{ iceServers: RTCIceServer[]; relay: boolean; seconds: number }>>;
  roomSignal(room: string, to: string, type: 'offer' | 'answer', sdp: string): Promise<Result<void>>;
  roomMuted(room: string, on: boolean): Promise<Result<void>>;
  roomScreen(room: string, on: boolean): Promise<Result<void>>;
  /** `starting`: asked while the page starts, when an answer of a moment ago will do. */
  me(starting?: boolean): Promise<Result<User>>;
  /** With two-step sign-in on, the first try answers `code_required`; the same again with the code signs in. */
  /** `code` may be the backup code; then `backupCode` is the one that replaces it, to be shown. */
  signIn(gomId: string, password: string, code?: string): Promise<Result<User & { backupCode?: string | null }>>;
  signOut(): Promise<Result<void>>;
  /** This person's keys as the server holds them (docs/encryption.md); 404 while encryption is off. */
  keys(device?: string): Promise<Result<ServerKeys>>;
  setUpKeys(body: NewKeys): Promise<Result<void>>;
  joinDevice(id: string, body: { accountKey: string; publicKey: string; certificate: string }): Promise<Result<void>>;
  /** `replaces`: the account key being replaced, null when there is none. */
  startOverKeys(body: NewKeys & { password: string; replaces: string | null }): Promise<Result<void>>;
  newBackup(body: { password: string; accountKey: string; wrappedKey: string; data: string; version: number }): Promise<Result<void>>;
  /** Linking by QR code (docs/encryption.md §5): a request to be given keys, open for `seconds`. */
  openLink(): Promise<Result<{ id: string; seconds: number }>>;
  chatKeys(conversation: string, after: number): Promise<Result<ServerChatKeys>>;
  /** 409 `step_taken`: another device's step got this number first. */
  chatStep(conversation: string, number: number, step: { suite: number; commit: string | null; groupInfo: string; devices: string[]; welcome?: string; added?: string[]; unusable?: string[]; people?: string[]; restart?: true }): Promise<Result<void>>;
  /** Publishes this device's key package (MLS). */
  setKeyPackage(keyPackage: string): Promise<Result<void>>;
  /** This person's own content keys for a chat, each sealed under their backup key. */
  contentKeys(conversation: string): Promise<Result<{ keys: { number: number; sealed: string }[] }>>;
  addContentKeys(body: { accountKey: string; keys: { conversation: string; number: number; sealed: string }[] }): Promise<Result<void>>;
  /** The account's encryption key, certified by the account key, for others to hand earlier keys to (E2E-54). */
  setEncryptionKey(body: { accountKey: string; publicKey: string; certificate: string }): Promise<Result<void>>;
  /** Earlier content keys of a chat, sealed to the other person (E2E-56). */
  handKeys(conversation: string, body: { to: string; accountKey: string; keys: { number: number; sealed: string; signature: string }[] }): Promise<Result<void>>;
  handovers(conversation: string): Promise<Result<{ keys: { from: string; device: string; number: number; sealed: string; signature: string }[] }>>;
  /** The public keys of those who have left a group and whose sealed messages or reactions this person can see (E2E-36). */
  formerKeys(conversation: string): Promise<Result<{ former: FormerPerson[] }>>;
  /** All of this person's content keys, a page at a time: `after` is the last row of the page before. */
  allContentKeys(after?: { conversation: string; number: number }): Promise<Result<{ keys: { conversation: string; number: number; sealed: string }[]; more: boolean }>>;
  /** All that was handed to this person, a page at a time. */
  allHandovers(after?: { conversation: string; number: number }): Promise<Result<{ keys: { conversation: string; from: string; device: string; number: number; sealed: string; signature: string }[]; more: boolean }>>;
  /** Replaces the keys and the password in one step (E2E-65); with a backup code used, the next one is given. */
  replaceKeys(body: ReplaceKeys): Promise<Result<{ backupCode?: string } | undefined>>;
  /** What the person's devices keep about others' keys, each row sealed under the backup key (E2E-60). */
  keptPins(): Promise<Result<{ pins: { about: string; sealed: string }[] }>>;
  keepPin(about: string, body: { accountKey: string; sealed: string }): Promise<Result<void>>;
  sendSealed(conversation: string, clientId: string, sealed: { keyNumber: number; ciphertext: string; signature: string }, replyTo?: string, attachments?: string[], mentioned?: Mentioned): Promise<Result<ChatMessage>>;
  /** For the session that asked: the sealed keys, once; null while there are none. */
  takeLink(id: string): Promise<Result<{ sealed: string | null }>>;
  /** For the device that scanned: what the one asking is called. */
  linkDevice(id: string): Promise<Result<{ device: string }>>;
  answerLink(id: string, sealed: string): Promise<Result<void>>;
  /** For the new device, having scanned a computer's code: its stamped public key. */
  askLink(id: string, ask: string): Promise<Result<void>>;
  /** For the computer that showed the code: who scanned it, null while nobody has. */
  askedLink(id: string): Promise<Result<{ ask: string | null; device: string | null }>>;
  peekInvite(token: string): Promise<Result<{ invitedBy: string }>>;
  /** The new account; `group`: the group the invite put them in, if any. */
  join(token: string, body: JoinBody): Promise<Result<User & { group?: string | null }>>;
  peekReset(token: string): Promise<Result<{ gomId: string; displayName: string; twoStep?: boolean }>>;
  reset(token: string, password: string, code?: string): Promise<Result<User & { backupCode?: string | null }>>;
  sessions(): Promise<Result<SessionInfo[]>>;
  accountNotices(): Promise<Result<AccountNotice[]>>;
  /** "OK", or "It was me". */
  dismissNotice(id: string): Promise<Result<void>>;
  /** "Not me": ends the new sign-in the notice is about. */
  notMe(id: string, password: string): Promise<Result<void>>;
  endSession(id: string, password: string): Promise<Result<void>>;
  /** Signs out every other device at once. */
  endOtherSessions(password: string, device?: string): Promise<Result<{ ended: number }>>;
  /** `days` 1 to 30 and `uses` 1 to 100 (0 for any number); without them the server's defaults. */
  createInvite(options?: { days: number; uses: number; group?: string }): Promise<Result<Issued>>;
  invites(): Promise<Result<Invite[]>>;
  revokeInvite(id: string): Promise<Result<void>>;
  members(): Promise<Result<Member[]>>;
  /** Whether anyone may ask to join (the sign-in page offers it). */
  signUpOpen(): Promise<Result<{ open: boolean }>>;
  signUp(body: SignUpBody): Promise<Result<User>>;
  /** The person takes back their own request: the account goes. */
  withdrawSignUp(): Promise<Result<void>>;
  signUpRequests(): Promise<Result<{ open: boolean; requests: JoinRequest[] }>>;
  /** The privacy page's form: anyone may write to the owner. `website` is the hidden field a person leaves empty. */
  contact(body: string, replyTo: string, website: string): Promise<Result<void>>;
  contactMessages(): Promise<Result<{ messages: ContactMessage[] }>>;
  deleteContact(id: string): Promise<Result<void>>;
  /** Accepts the terms of this version, and separately data leaving Vietnam. */
  acceptTerms(version: string): Promise<Result<void>>;
  report(what: ReportRequest): Promise<Result<void>>;
  reports(): Promise<Result<{ reports: OwnerReport[] }>>;
  closeReport(id: string): Promise<Result<void>>;
  removeReported(id: string): Promise<Result<void>>;
  setSignUpOpen(open: boolean): Promise<Result<void>>;
  approveJoin(gomId: string, group?: string): Promise<Result<void>>;
  refuseJoin(gomId: string): Promise<Result<void>>;
  deleteJoin(gomId: string): Promise<Result<void>>;
  storage(): Promise<Result<Storage>>;
  /** Deletes a group nobody is in, with everything in it. */
  deleteEmptyGroup(id: string): Promise<Result<void>>;
  trimPreview(rule: TrimRule): Promise<Result<TrimResult>>;
  /** Removes for good what the rule covers; `confirm` is what the owner typed ("Delete"). */
  trimFiles(rule: TrimRule, confirm: string): Promise<Result<TrimResult>>;
  /** Messages sent before `before`, in `where` ('all', 'direct' or a group's id). */
  trimMessagesPreview(rule: MessageTrimRule): Promise<Result<MessageTrimResult>>;
  trimMessages(rule: MessageTrimRule, confirm: string): Promise<Result<MessageTrimResult>>;
  /** `turnOffTwoStep`: for someone who lost both the phone and the backup code. */
  resetLink(gomId: string, turnOffTwoStep: boolean): Promise<Result<Issued>>;
  setNickname(displayName: string): Promise<Result<User>>;
  /** `code` is the 6-digit one, needed with two-step sign-in on. */
  changePassword(current: string, password: string, code?: string): Promise<Result<NewBackupCode | void>>;
  /** A new key for an authenticator app (typed in, opened, or as a QR code); nothing is kept until twoStepOn. */
  twoStepNew(): Promise<Result<TwoStepKey>>;
  twoStepOn(key: string, code: string, password: string): Promise<Result<NewBackupCode>>;
  newBackupCode(code: string, password: string): Promise<Result<NewBackupCode>>;
  twoStepOff(code: string, password: string): Promise<Result<void>>;
  /** Lets devices that never signed in try the password again, after too many wrong tries closed it. */
  reopenSignIn(password: string): Promise<Result<void>>;
  /** Deletes your own account for good; `gomId` is what the person typed to confirm it. */
  deleteAccount(gomId: string, password: string): Promise<Result<void>>;
  /** Makes this picture your profile picture (the server keeps a square from its middle); the answer is its id. */
  setAvatar(picture: Blob, crop?: Crop): Promise<Result<{ avatar: string }>>;
  /** Your picker's packs: those you made or saved, newest first, then the owner's standard ones. */
  stickerPacks(): Promise<Result<CustomPack[]>>;
  createStickerPack(name: string): Promise<Result<CustomPack>>;
  renameStickerPack(id: string, name: string): Promise<Result<void>>;
  /** Takes your pack out of everyone's picker; stickers already sent still show. */
  deleteStickerPack(id: string): Promise<Result<void>>;
  addSticker(pack: string, picture: Blob): Promise<Result<{ id: string; code: string }>>;
  deleteSticker(id: string): Promise<Result<void>>;
  /** The pack a sticker in a message belongs to (for someone who can see that message). */
  packOfSticker(sticker: string, message: string): Promise<Result<FoundPack>>;
  saveStickerPack(pack: string, sticker: string, message: string): Promise<Result<void>>;
  unsaveStickerPack(pack: string): Promise<Result<void>>;
  hideStickerPack(pack: string): Promise<Result<void>>;
  showStickerPack(pack: string): Promise<Result<void>>;
  /** The owner: every pack with its maker; make one of the owner's own standard; remove one entirely. */
  allStickerPacks(): Promise<Result<OwnerPack[]>>;
  setPackStandard(pack: string, standard: boolean): Promise<Result<void>>;
  removeStickerPack(pack: string): Promise<Result<void>>;
  removeAvatar(): Promise<Result<void>>;
  /** The cover: a still picture, cut to the strip chosen. */
  setCover(picture: Blob, crop?: Crop): Promise<Result<{ cover: string }>>;
  removeCover(): Promise<Result<void>>;
  /** "Giới thiệu"; empty takes it away. The answer is the text as the server keeps it. */
  setAbout(about: string): Promise<Result<{ about: string | null }>>;
  /** A group's picture, by its leader or a deputy. */
  setGroupAvatar(conversation: string, picture: Blob, crop?: Crop): Promise<Result<{ avatar: string }>>;
  removeGroupAvatar(conversation: string): Promise<Result<void>>;
  /** The server's key for notifications and whether this device gets them; a failure (404) means push is off on this server. */
  pushState(): Promise<Result<PushState>>;
  setPush(subscription: DeviceSubscription, level: PushLevel): Promise<Result<void>>;
  /** Forgets this device: the app's registration when that is what it had, else the browser's. */
  removePush(subscription?: DeviceSubscription | null): Promise<Result<void>>;
  disableMember(gomId: string): Promise<Result<void>>;
  enableMember(gomId: string): Promise<Result<void>>;
  friends(): Promise<Result<FriendLists>>;
  askFriend(gomId: string): Promise<Result<{ status: 'pending' | 'friends' }>>;
  acceptFriend(gomId: string): Promise<Result<void>>;
  /** Declines a request sent to you, or cancels one you sent. */
  withdrawFriend(gomId: string): Promise<Result<void>>;
  unfriend(gomId: string): Promise<Result<void>>;
  /** The people you blocked: names only, as they need not be friends (their Gom ID is not yours to see). */
  blocks(): Promise<Result<Blocked[]>>;
  block(gomId: string): Promise<Result<void>>;
  /** Someone you share a conversation with, friend or not. */
  blockById(userId: string): Promise<Result<void>>;
  unblock(userId: string): Promise<Result<void>>;
  conversations(): Promise<Result<Conversation[]>>;
  openDirect(gomId: string): Promise<Result<{ id: string }>>;
  /** The newest page, or the page before `before`; with `to` as well, everything from that message up to `before` in one page (a jump back). */
  history(conversation: string, before?: number, to?: string, limit?: number): Promise<Result<{ messages: ChatMessage[]; hasMore: boolean; lastSeq: number }>>;
  recall(conversation: string, message: string): Promise<Result<void>>;
  /** Someone else's message: a group's leader, or the owner. */
  removeMessage(conversation: string, message: string): Promise<Result<void>>;
  /** The servers for a call's connection: before calling (the chat) or answering (the call), or again during a long call. */
  callServers(about: { conversationId: string } | { callId: string }): Promise<Result<CallServers>>;
  /** Calls the friend of a one-to-one chat with this offer; `clientId` makes a retry the same call. */
  startCall(conversation: string, clientId: string, offer: string, video: boolean): Promise<Result<CallInfo>>;
  /** Tells the other side your camera went on or off. */
  callCamera(id: string, on: boolean): Promise<Result<void>>;
  /** Takes or gives back the one turn at sharing a screen. */
  callScreen(id: string, on: boolean): Promise<Result<void>>;
  getCall(id: string): Promise<Result<CallInfo>>;
  acceptCall(id: string, answer: string): Promise<Result<CallInfo>>;
  declineCall(id: string): Promise<Result<void>>;
  /** Ends the call; `leaving` lets the request finish while the page closes. */
  hangUp(id: string, leaving?: boolean): Promise<Result<void>>;
  /** A new offer or answer mid-call (a restart of the connection). */
  callSdp(id: string, type: 'offer' | 'answer', sdp: string): Promise<Result<{ rev: number }>>;
  /** "Still here", every `aliveSeconds` while in a call. */
  callAlive(id: string): Promise<Result<void>>;
  /** How far the other members have read. Empty, with `enabled: false`, when you have hidden yours. */
  reads(conversation: string): Promise<Result<{ enabled: boolean; reads: { userId: string; seq: number }[]; delivered?: { userId: string; seq: number }[] }>>;
  setReceipts(enabled: boolean): Promise<Result<void>>;
  /** The person's language, for every device and their notifications. */
  setLanguage(language: Language): Promise<Result<void>>;
  /** The colour of the person's pages, for every device. */
  setPalette(palette: string): Promise<Result<void>>;
  /** The background behind the person's messages, for every device. */
  setPattern(pattern: string): Promise<Result<void>>;
  send(conversation: string, clientId: string, body: string, replyTo?: string, attachments?: string[], mentions?: string[], noMentions?: boolean): Promise<Result<ChatMessage>>;
  /** Sends a message whose files were sealed on this device; e2e.js seals their keys into it. Refused without it: never sent readable. */
  sendFiles(conversation: string, clientId: string, body: string, files: FileRef[], replyTo?: string, mentions?: string[]): Promise<Result<ChatMessage>>;
  /** Sends one sticker, the whole message (no words, no files). */
  sendSticker(conversation: string, clientId: string, sticker: string, replyTo?: string): Promise<Result<ChatMessage>>;
  /** The pictures ("image") or files ("file") of a conversation, newest first; `before` is the seq of the last item of the page you have. */
  /** A page of pictures or files; with `to`, every one from that picture's message on, so the viewer can open on it (one answer, one drawing). */
  /** `messages`: the encrypted ones the sealed items belong to, for this device to open them (e2e/page.ts). */
  media(conversation: string, kind: 'image' | 'file', before?: number, to?: string): Promise<Result<{ items: MediaItem[]; hasMore: boolean; messages?: MediaMessage[] | null }>>;
  /** Copies a picture or file you may see into another conversation as a new upload of yours (not yet in a message): this is how it is forwarded. */
  copyAttachment(conversation: string, from: string): Promise<Result<Attachment>>;
  /** A video's still picture, made on this device, sent after the video and before the message. */
  setPoster(attachment: string, picture: Blob): Promise<Result<void>>;
  /** Sends one picture or file to a conversation (not yet in a message). `onProgress` gets 0 to 1 while the bytes go up. */
  /** `poster`: a video's still picture, for a chat that seals it with the video (e2e/page.ts); elsewhere it follows with `setPoster`. */
  upload(conversation: string, file: Blob & { name?: string }, onProgress: (fraction: number) => void, poster?: Blob | null): Promise<Result<Attachment>>;
  /** A file sealed on this device goes up as bytes the server cannot read; its small version follows with `setPoster`. */
  uploadSealed(conversation: string, kind: Attachment['kind'], sealed: Blob, onProgress: (fraction: number) => void): Promise<Result<Attachment>>;
  /** The sealed bytes of one, or of its small version. */
  sealedBytes(attachment: string, small: boolean): Promise<Result<Uint8Array<ArrayBuffer>>>;
  markRead(conversation: string, seq: number): Promise<Result<void>>;
  /** This device has the conversation up to here. */
  markDelivered(conversation: string, seq: number): Promise<Result<void>>;
  /** In an encrypted chat e2e.js hands `body` on as the sealed new words. */
  edit(conversation: string, message: string, body: string | SealedWords, mentions?: string[], mentionsAll?: boolean): Promise<Result<void>>;
  react(conversation: string, message: string, emoji: string | SealedEmoji): Promise<Result<void>>;
  unreact(conversation: string, message: string): Promise<Result<void>>;
  /** In an encrypted chat e2e.js searches on the device, handing on what it has as it goes; `progress` false: stop. */
  search(conversation: string, query: string, progress?: (sofar: SearchSoFar) => boolean): Promise<Result<{ results: ChatMessage[]; reached?: string | null }>>;
  pins(conversation: string): Promise<Result<{ pins: ChatMessage[] }>>;
  pin(conversation: string, message: string): Promise<Result<void>>;
  unpin(conversation: string, message: string): Promise<Result<void>>;
  hideMessage(conversation: string, message: string): Promise<Result<void>>;
  createGroup(title: string, members: string[]): Promise<Result<{ id: string }>>;
  groupMembers(conversation: string): Promise<Result<GroupMember[]>>;
  /** The card of someone you are friends with or share a conversation with; anybody else (and you) is a 404. */
  person(userId: string): Promise<Result<PersonCard>>;
  /** 204 when the person is in; 202 with status "pending" when the group asks for approval first. */
  addMember(conversation: string, gomId: string): Promise<Result<{ status: 'pending' } | undefined>>;
  leaveGroup(conversation: string): Promise<Result<void>>;
  /** Without `until`, muting lasts until it is turned back on. */
  setMute(conversation: string, muted: boolean, until?: string): Promise<Result<void>>;
  /** A conversation's own colour and background for everyone in it; null for either: each person's own. */
  setLook(conversation: string, palette: string | null, pattern: string | null): Promise<Result<void>>;
  /** Your own colour and background for the conversation, seen by you alone; null for either follows the shared one. */
  setMyLook(conversation: string, palette: string | null, pattern: string | null): Promise<Result<void>>;
  setWordsHidden(conversation: string, on: boolean): Promise<Result<void>>;
  /** Your pinned conversations in the order given (each once). */
  orderPins(order: string[]): Promise<Result<void>>;
  /** Disappearing messages for everyone in the conversation: seconds, or null to keep messages for good. */
  setDisappear(conversation: string, seconds: number | null): Promise<Result<void>>;
  /** The "..." menu of a conversation in the list: each is yours alone. */
  setPinned(conversation: string, on: boolean): Promise<Result<void>>;
  setMarkedUnread(conversation: string, on: boolean): Promise<Result<void>>;
  /** Out of your list until something new is said in it. */
  setHidden(conversation: string, on: boolean): Promise<Result<void>>;
  /** Deletes the conversation for you: what was said so far is gone for you alone. */
  clearConversation(conversation: string): Promise<Result<void>>;
  renameGroup(conversation: string, title: string): Promise<Result<void>>;
  removeMember(conversation: string, userId: string, ban?: boolean): Promise<Result<void>>;
  setJoinApproval(conversation: string, on: boolean): Promise<Result<void>>;
  joinRequests(conversation: string): Promise<Result<{ requests: JoinRequestRow[] }>>;
  approveRequest(conversation: string, userId: string): Promise<Result<void>>;
  declineRequest(conversation: string, userId: string): Promise<Result<void>>;
  bans(conversation: string): Promise<Result<{ bans: BanRow[] }>>;
  unban(conversation: string, userId: string): Promise<Result<void>>;
  setRole(conversation: string, userId: string, role: 'deputy' | 'member'): Promise<Result<void>>;
  handOver(conversation: string, userId: string): Promise<Result<void>>;
  disband(conversation: string): Promise<Result<void>>;
  askMember(conversation: string, userId: string): Promise<Result<{ status: 'pending' | 'friends' }>>;
}

const PASSWORD_FIELDS = ['password', 'current', 'newPassword'];
const carriesRecoveryKey = (body: unknown): boolean => typeof body === 'object' && body !== null && PASSWORD_FIELDS.some((field) => {
  const value = (body as Record<string, unknown>)[field];
  return typeof value === 'string' && isRecoveryKeyAsWritten(value);
});

/** The browser sends the Origin header itself on same-origin POST and DELETE; the server checks it. */
/**
 * How long a request may take before the page gives up on it and calls it a network failure. Without one, a request lost on a bad mobile
 * line could hang for minutes, and the messages queued behind it in a conversation with it. Giving up is safe: a message is sent again
 * with the same client id, so the server stores it once.
 */
export const REQUEST_TIMEOUT_MS = 30_000;
/** The owner's trims work through every conversation: they get longer. */
const SLOW_REQUEST_TIMEOUT_MS = 300_000;
/** An upload is given up when no byte has gone for this long (a large file on a slow line takes minutes, but it keeps moving). */
export const UPLOAD_STALL_MS = 60_000;

/**
 * What the page does when the server says something about the whole page: `onPending`, this account is a request to join still
 * waiting (show the waiting screen); `onLanguage`, the person's language is not this page's (remember it and load the page again).
 */
export interface ApiHooks {
  onPending?: () => void; onLanguage?: (chosen: Language) => void; onPalette?: (chosen: string) => void; onPattern?: (chosen: string) => void;
  /** The signed-in person has not accepted the current terms. */
  onTerms?: () => void;
  /**
   * The server has moved past this page's code ("update_required"), or past the app that carries it ("app_update_required"): it
   * must be reloaded, or the app updated, before asking anything more.
   */
  onTooOld?: () => void;
  /** The person signed this device out from another one: what it keeps for them is wiped (ACC-31). */
  onEndedByYou?: (user: string) => Promise<void> | void;
}

/** A first setup: all base64. */
export interface NewKeys { accountKey: string; wrappedKey: string; data: string; device: { id: string; publicKey: string; certificate: string } }
/** Everything a replacement of keys sends (docs/encryption.md §6). */
export interface ReplaceKeys {
  password: string; newPassword: string; code?: string;
  replaces: string; accountKey: string; wrappedKey: string; data: string; encryptionKey: string; encryptionCertificate: string;
  device: { id: string; publicKey: string; certificate: string; keyPackage: string };
  keys: { conversation: string; number: number; sealed: string }[];
  unreadable: { conversation: string; number: number }[];
  pins: { about: string; sealed: string }[];
}

export interface ServerKeys {
  accountKey: string | null;
  backup: { wrappedKey: string; data: string; version: number; updatedAt: string } | null;
  /** How the device asked about stands: `unbound` must be joined to this session before anything else. */
  device: 'known' | 'unbound' | 'removed' | 'unknown';
}

/** The call protocol the page speaks (the server's CallEndpoints.ProtocolVersion; a test checks the two match). */
export const CALL_PROTOCOL = 1;

/** Every request says which code number the page runs (the server's Pages.PageVersionHeader; a test checks the two match). */
const PAGE_VERSION_HEADER = 'Gom-Page-Version';
/** A page the app carries itself says none: what holds it back is the app's own release (PLT-44). */
const versionHeaders = (): Record<string, string> => (isBundled() ? {} : { [PAGE_VERSION_HEADER]: String(limits().pageVersion) });
const TOO_OLD: ReadonlySet<string> = new Set(['update_required', 'app_update_required']);

/** The square of a chosen picture to keep; nothing: the server takes the middle. */
/** The failures for want of a connection of a request that was to do something, not to read it. */
export const triedToAct = new WeakSet<Failure>();

const cropQuery = (crop?: Crop): string => crop === undefined ? '' : `?x=${crop.x}&y=${crop.y}&size=${crop.size}`;

/** How long an answer about who is signed in is given again. */
const ME_KEPT_MS = 3000;

export function createApi(fetchFn: typeof fetch = (input, init) => fetch(input, init), makeXhr: () => XMLHttpRequest = () => new XMLHttpRequest(), hooks: ApiHooks = {}): Api {
  /**
   * The last answer about who is signed in. Several parts of a page ask as it starts, one after another, and each trip is waited for:
   * those share one answer. Dropped by anything that changes something, by a refusal, and by time. Any other ask is a new one.
   */
  let kept: { at: number; answer: Promise<Result<User>> } | null = null;

  async function call<T>(method: string, path: string, body?: unknown, timeoutMs = REQUEST_TIMEOUT_MS, keepalive = false, link?: string): Promise<Result<T>> {
    if (method !== 'GET') kept = null;
    // An invite or reset link's secret goes in a header, never in an address (INV-14).
    const headers = { ...versionHeaders(), ...(link === undefined ? {} : { 'Gom-Link': link }) };
    // The one place every password goes through: a password manager may fill the recovery key into any of those fields (E2E-18).
    if (limits().encryption && carriesRecoveryKey(body)) return { ok: false, status: 0, error: 'recovery_key' };
    let response: Response;
    try {
      response = await fetchFn(path, {
        method,
        credentials: 'same-origin',
        signal: AbortSignal.timeout(timeoutMs),
        ...(keepalive ? { keepalive } : {}),
        ...(body === undefined ? { headers }
          : body instanceof Blob ? { headers: { 'Content-Type': 'application/octet-stream', ...headers }, body }
          : { headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }),
      });
    } catch {
      const unsent: Failure = { ok: false, status: 0, error: 'network' };
      if (method !== 'GET') triedToAct.add(unsent);
      return unsent;
    }
    if (response.ok) {
      if (response.status === 204) return { ok: true, data: undefined as T };
      try { return { ok: true, data: (await response.json()) as T }; } catch { return { ok: false, status: response.status, error: 'server' }; }
    }
    const failed = await failure(response);
    if (failed.error === 'pending_approval') hooks.onPending?.();
    // Before the answer goes on: a page leaves for sign-in on it, and the keys must be gone first.
    if (failed.endedByYou !== undefined) await hooks.onEndedByYou?.(failed.endedByYou);
    if (TOO_OLD.has(failed.error)) hooks.onTooOld?.();
    return failed;
  }

  const from = (after?: { conversation: string; number: number }) => (after === undefined ? '' : `?after=${enc(after.conversation)}&number=${after.number}`);
  const linked = <T>(method: string, path: string, link: string, body?: unknown) => call<T>(method, path, body, REQUEST_TIMEOUT_MS, false, link);

  /** fetch cannot tell how much of an upload has gone, so uploads use XMLHttpRequest. */
  function upload(conversation: string, file: Blob, query: string, onProgress: (fraction: number) => void): Promise<Result<Attachment>> {
    return new Promise((resolve) => {
      const xhr = makeXhr();
      xhr.open('POST', `/api/conversations/${encodeURIComponent(conversation)}/attachments?${query}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      for (const [name, value] of Object.entries(versionHeaders())) xhr.setRequestHeader(name, value);
      // Given up when nothing has moved for a while; every bit of progress starts the wait again.
      let stall = 0;
      const watch = () => { clearTimeout(stall); stall = setTimeout(() => xhr.abort(), UPLOAD_STALL_MS) as unknown as number; };
      xhr.upload.onprogress = (e) => { watch(); if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total); };
      xhr.onerror = xhr.ontimeout = xhr.onabort = () => { clearTimeout(stall); resolve({ ok: false, status: 0, error: 'network' }); };
      xhr.onload = () => {
        clearTimeout(stall);
        let json: unknown = null;
        try { json = JSON.parse(xhr.responseText); } catch { /* not JSON: a proxy's own answer */ }
        if (xhr.status >= 200 && xhr.status < 300 && json !== null) { resolve({ ok: true, data: json as Attachment }); return; }
        const code = typeof json === 'object' && json !== null ? (json as { error?: unknown }).error : undefined;
        const error: ErrorCode = typeof code === 'string' && SERVER_CODES.has(code) ? (code as ErrorCode)
          : xhr.status === 413 ? 'too_large' : xhr.status === 401 ? 'unauthorized' : xhr.status >= 500 ? 'server' : 'unknown';
        if (TOO_OLD.has(error)) hooks.onTooOld?.();
        resolve({ ok: false, status: xhr.status, error });
      };
      xhr.send(file);
      watch();
    });
  }

  const enc = encodeURIComponent;
  /** An answer that is a file, not JSON. */
  async function sealedBytes(attachment: string, small: boolean): Promise<Result<Uint8Array<ArrayBuffer>>> {
    try {
      const response = await fetchFn(`/api/attachments/${enc(attachment)}${small ? '/thumb' : ''}`,
        { credentials: 'same-origin', headers: versionHeaders(), signal: AbortSignal.timeout(SLOW_REQUEST_TIMEOUT_MS) });
      if (response.ok) return { ok: true, data: new Uint8Array(await response.arrayBuffer()) };
      const failed = await failure(response);
      if (TOO_OLD.has(failed.error)) hooks.onTooOld?.();
      return failed;
    } catch {
      return { ok: false, status: 0, error: 'network' };
    }
  }

  async function askMe(): Promise<Result<User>> {
    const result = await call<User>('GET', '/api/me');
    if (result.ok && result.data.language !== undefined && result.data.language !== language) hooks.onLanguage?.(result.data.language);
    if (result.ok && result.data.palette !== undefined) hooks.onPalette?.(result.data.palette);
    if (result.ok && result.data.termsNeeded === true) hooks.onTerms?.();
    if (result.ok && result.data.pattern !== undefined) hooks.onPattern?.(result.data.pattern);
    return result;
  }

  return {
    upload: (conversation, file, onProgress) => upload(conversation, file, `name=${enc(file.name ?? say.chat.fileFallbackName)}`, onProgress),
    uploadSealed: (conversation, kind, sealed, onProgress) => upload(conversation, sealed, `sealed=true&kind=${kind}`, onProgress),
    sealedBytes,
    me: (starting) => {
      if (starting === true && kept !== null && Date.now() - kept.at < ME_KEPT_MS) return kept.answer;
      const answer = askMe();
      kept = { at: Date.now(), answer };
      void answer.then((result) => { if (!result.ok && kept?.answer === answer) kept = null; });
      return answer;
    },
    signIn: (gomId, password, code) => call('POST', '/api/session', code === undefined ? { gomId, password } : { gomId, password, code }),
    signOut: () => call('DELETE', '/api/session'),
    keys: (device) => call('GET', device === undefined ? '/api/keys' : `/api/keys?device=${enc(device)}`),
    setUpKeys: (body) => call('PUT', '/api/keys', body),
    joinDevice: (id, body) => call('PUT', `/api/keys/devices/${enc(id)}`, body),
    startOverKeys: (body) => call('POST', '/api/keys/reset', body),
    newBackup: (body) => call('PUT', '/api/keys/backup', body),
    openLink: () => call('POST', '/api/keys/link'),
    chatKeys: (conversation, after) => call('GET', `/api/keys/chats/${enc(conversation)}?after=${after}`),
    chatStep: (conversation, number, step) => call('PUT', `/api/keys/chats/${enc(conversation)}/steps/${number}`, step),
    setKeyPackage: (keyPackage) => call('PUT', '/api/keys/package', { keyPackage }),
    contentKeys: (conversation) => call('GET', `/api/keys/content/${enc(conversation)}`),
    addContentKeys: (body) => call('POST', '/api/keys/content', body),
    setEncryptionKey: (body) => call('PUT', '/api/keys/encryption', body),
    handKeys: (conversation, body) => call('POST', `/api/keys/handover/${enc(conversation)}`, body),
    handovers: (conversation) => call('GET', `/api/keys/handover/${enc(conversation)}`),
    formerKeys: (conversation) => call('GET', `/api/keys/chats/${enc(conversation)}/former`),
    allContentKeys: (after) => call('GET', `/api/keys/content${from(after)}`),
    allHandovers: (after) => call('GET', `/api/keys/handover${from(after)}`),
    replaceKeys: (body) => call('POST', '/api/keys/replace', body),
    keptPins: () => call('GET', '/api/keys/pins'),
    keepPin: (about, body) => call('PUT', `/api/keys/pins/${enc(about)}`, body),
    sendSealed: (conversation, clientId, sealed, replyTo, attachments, mentioned) => call('POST', `/api/conversations/${enc(conversation)}/messages`, { clientId, sealed, replyTo, attachments, ...mentioned }),
    takeLink: (id) => call('GET', `/api/keys/link/${enc(id)}`),
    linkDevice: (id) => call('GET', `/api/keys/link/${enc(id)}/device`),
    answerLink: (id, sealed) => call('PUT', `/api/keys/link/${enc(id)}`, { sealed }),
    askLink: (id, ask) => call('PUT', `/api/keys/link/${enc(id)}/ask`, { ask }),
    askedLink: (id) => call('GET', `/api/keys/link/${enc(id)}/ask`),
    peekInvite: (token) => linked('GET', '/api/join', token),
    join: (token, body) => linked('POST', '/api/join', token, body),
    peekReset: (token) => linked('GET', '/api/reset', token),
    reset: (token, password, code) => linked('POST', '/api/reset', token, { password, code }),
    sessions: () => call('GET', '/api/sessions'),
    accountNotices: () => call('GET', '/api/me/notices'),
    dismissNotice: (id) => call('POST', `/api/me/notices/${enc(id)}/ok`),
    notMe: (id, password) => call('POST', `/api/me/notices/${enc(id)}/not-me`, { password }),
    endSession: (id, password) => call('DELETE', `/api/sessions/${enc(id)}`, { password }),
    endOtherSessions: (password, device) => call('POST', '/api/sessions/end-others', { password, device }),
    createInvite: (options) => call('POST', '/api/invites', options),
    invites: () => call('GET', '/api/invites'),
    revokeInvite: (id) => call('DELETE', `/api/invites/${enc(id)}`),
    members: () => call('GET', '/api/users'),
    signUpOpen: () => call('GET', '/api/sign-up'),
    signUp: (body) => call('POST', '/api/sign-up', body),
    withdrawSignUp: () => call('DELETE', '/api/sign-up'),
    signUpRequests: () => call('GET', '/api/join-requests'),
    contact: (body, replyTo, website) => call('POST', '/api/contact', { body, replyTo, website }),
    contactMessages: () => call('GET', '/api/contact'),
    deleteContact: (id) => call('DELETE', `/api/contact/${enc(id)}`),
    acceptTerms: (version) => call('POST', '/api/me/terms', { version, acceptTerms: true, acceptTransfer: true }),
    report: (what) => call('POST', '/api/reports', what),
    reports: () => call('GET', '/api/owner/reports'),
    closeReport: (id) => call('DELETE', `/api/owner/reports/${enc(id)}`),
    removeReported: (id) => call('DELETE', `/api/owner/reports/${enc(id)}/message`),
    setSignUpOpen: (open) => call('PUT', '/api/sign-up-open', { open }),
    approveJoin: (gomId, group) => call('POST', `/api/join-requests/${enc(gomId)}/approve`, group === undefined ? undefined : { group }),
    refuseJoin: (gomId) => call('POST', `/api/join-requests/${enc(gomId)}/refuse`),
    deleteJoin: (gomId) => call('DELETE', `/api/join-requests/${enc(gomId)}`),
    storage: () => call('GET', '/api/owner/storage'),
    deleteEmptyGroup: (id) => call('DELETE', `/api/owner/groups/${enc(id)}`),
    trimPreview: (rule) => call('POST', '/api/owner/trim/files/preview', rule),
    trimFiles: (rule, confirm) => call('POST', '/api/owner/trim/files', { ...rule, confirm }, SLOW_REQUEST_TIMEOUT_MS),
    trimMessagesPreview: (rule) => call('POST', '/api/owner/trim/messages/preview', rule),
    trimMessages: (rule, confirm) => call('POST', '/api/owner/trim/messages', { ...rule, confirm }, SLOW_REQUEST_TIMEOUT_MS),
    resetLink: (gomId, turnOffTwoStep) => call('POST', `/api/users/${enc(gomId)}/reset-link`, { turnOffTwoStep }),
    setNickname: (displayName) => call('PATCH', '/api/me', { displayName }),
    changePassword: (current, password, code) => call('PUT', '/api/me/password', { current, password, code }),
    twoStepNew: () => call('GET', '/api/me/two-step/new'),
    twoStepOn: (key, code, password) => call('PUT', '/api/me/two-step', { key, code, password }),
    twoStepOff: (code, password) => call('POST', '/api/me/two-step/off', { code, password }),
    newBackupCode: (code, password) => call('POST', '/api/me/two-step/backup-code', { code, password }),
    reopenSignIn: (password) => call('POST', '/api/me/sign-in/reopen', { password }),
    deleteAccount: (gomId, password) => call('DELETE', '/api/me', { gomId, password }),
    setAvatar: (picture, crop) => call('PUT', `/api/me/avatar${cropQuery(crop)}`, picture, SLOW_REQUEST_TIMEOUT_MS),
    stickerPacks: () => call('GET', '/api/sticker-packs'),
    createStickerPack: (name) => call('POST', '/api/sticker-packs', { name }),
    renameStickerPack: (id, name) => call('PUT', `/api/sticker-packs/${enc(id)}`, { name }),
    deleteStickerPack: (id) => call('DELETE', `/api/sticker-packs/${enc(id)}`),
    addSticker: (pack, picture) => call('POST', `/api/sticker-packs/${enc(pack)}/stickers`, picture, SLOW_REQUEST_TIMEOUT_MS),
    deleteSticker: (id) => call('DELETE', `/api/stickers/${enc(id)}`),
    packOfSticker: (sticker, message) => call('GET', `/api/stickers/${enc(sticker)}/pack?message=${enc(message)}`),
    saveStickerPack: (pack, sticker, message) => call('PUT', `/api/sticker-packs/${enc(pack)}/saved?sticker=${enc(sticker)}&message=${enc(message)}`),
    unsaveStickerPack: (pack) => call('DELETE', `/api/sticker-packs/${enc(pack)}/saved`),
    hideStickerPack: (pack) => call('PUT', `/api/sticker-packs/${enc(pack)}/hidden`),
    showStickerPack: (pack) => call('DELETE', `/api/sticker-packs/${enc(pack)}/hidden`),
    allStickerPacks: () => call('GET', '/api/owner/sticker-packs'),
    setPackStandard: (pack, standard) => call('PUT', `/api/owner/sticker-packs/${enc(pack)}/standard`, { standard }),
    removeStickerPack: (pack) => call('DELETE', `/api/owner/sticker-packs/${enc(pack)}`),
    removeAvatar: () => call('DELETE', '/api/me/avatar'),
    setCover: (picture, crop) => call('PUT', `/api/me/cover${cropQuery(crop)}`, picture, SLOW_REQUEST_TIMEOUT_MS),
    removeCover: () => call('DELETE', '/api/me/cover'),
    setAbout: (about) => call('PUT', '/api/me/about', { about }),
    setGroupAvatar: (conversation, picture, crop) => call('PUT', `/api/conversations/${enc(conversation)}/avatar${cropQuery(crop)}`, picture, SLOW_REQUEST_TIMEOUT_MS),
    removeGroupAvatar: (conversation) => call('DELETE', `/api/conversations/${enc(conversation)}/avatar`),
    pushState: () => call('GET', '/api/push'),
    setPush: (subscription, level) => ('app' in subscription
      ? call('PUT', '/api/push/fcm', { token: subscription.app, level, video: subscription.video === true, screen: subscription.screen === true })
      : call('PUT', '/api/push', { ...subscription, level })),
    removePush: (subscription) => call('DELETE', subscription && 'app' in subscription ? '/api/push/fcm' : '/api/push'),
    disableMember: (gomId) => call('POST', `/api/users/${enc(gomId)}/disable`),
    enableMember: (gomId) => call('POST', `/api/users/${enc(gomId)}/enable`),
    friends: () => call('GET', '/api/friends'),
    askFriend: (gomId) => call('POST', '/api/friends/requests', { gomId }),
    acceptFriend: (gomId) => call('POST', `/api/friends/requests/${enc(gomId)}/accept`),
    withdrawFriend: (gomId) => call('DELETE', `/api/friends/requests/${enc(gomId)}`),
    unfriend: (gomId) => call('DELETE', `/api/friends/${enc(gomId)}`),
    blocks: () => call('GET', '/api/blocks'),
    block: (gomId) => call('POST', `/api/blocks/${enc(gomId)}`),
    blockById: (userId) => call('POST', `/api/blocks/by-id/${enc(userId)}`),
    unblock: (userId) => call('DELETE', `/api/blocks/by-id/${enc(userId)}`),
    conversations: () => call('GET', '/api/conversations'),
    openDirect: (gomId) => call('POST', '/api/conversations/direct', { gomId }),
    threads: (group) => call('GET', `/api/conversations/${enc(group)}/threads`),
    startThread: (group, name, rootMessageId) => call('POST', `/api/conversations/${enc(group)}/threads`, { name, rootMessageId }),
    closeThread: (thread, closed) => call('PUT', `/api/conversations/${enc(thread)}/closed`, { on: closed }),
    rooms: (group) => call('GET', `/api/conversations/${enc(group)}/rooms`),
    makeRoom: (group, name) => call('POST', `/api/conversations/${enc(group)}/rooms`, { name }),
    renameRoom: (room, name) => call('PATCH', `/api/rooms/${enc(room)}`, { name }),
    deleteRoom: (room) => call('DELETE', `/api/rooms/${enc(room)}`),
    joinRoom: (room) => call('POST', `/api/rooms/${enc(room)}/join`),
    leaveRoom: (room, leaving = false) => call('POST', `/api/rooms/${enc(room)}/leave`, undefined, REQUEST_TIMEOUT_MS, leaving),
    roomAlive: (room) => call('POST', `/api/rooms/${enc(room)}/alive`),
    roomRelay: (room) => call('POST', `/api/rooms/${enc(room)}/relay`),
    roomSignal: (room, to, type, sdp) => call('POST', `/api/rooms/${enc(room)}/signal`, { to, type, sdp }),
    roomMuted: (room, on) => call('POST', `/api/rooms/${enc(room)}/muted`, { on }),
    roomScreen: (room, on) => call('POST', `/api/rooms/${enc(room)}/screen`, { on }),
    history: (conversation, before, to, limit) => {
      const query = new URLSearchParams({ ...(before === undefined ? {} : { before: String(before) }), ...(before === undefined || to === undefined ? {} : { to }),
        ...(limit === undefined ? {} : { limit: String(limit) }) }).toString();
      return call('GET', `/api/conversations/${enc(conversation)}/messages${query === '' ? '' : `?${query}`}`);
    },
    send: (conversation, clientId, body, replyTo, attachments, mentions, noMentions) => call('POST', `/api/conversations/${enc(conversation)}/messages`, { clientId, body, replyTo, ...(attachments && attachments.length > 0 ? { attachments } : {}), ...(mentions && mentions.length > 0 ? { mentions } : {}), ...(noMentions ? { noMentions } : {}) }),
    sendFiles: async () => ({ ok: false, status: 409, error: 'chat_encrypted' }),
    sendSticker: (conversation, clientId, sticker, replyTo) => call('POST', `/api/conversations/${enc(conversation)}/messages`, { clientId, sticker, replyTo }),
    createGroup: (title, members) => call('POST', '/api/conversations/group', { title, members }),
    groupMembers: (conversation) => call('GET', `/api/conversations/${enc(conversation)}/members`),
    person: (userId) => call('GET', `/api/people/${enc(userId)}`),
    addMember: (conversation, gomId) => call('POST', `/api/conversations/${enc(conversation)}/members`, { gomId }),
    setLook: (conversation, palette, pattern) => call('PUT', `/api/conversations/${enc(conversation)}/look`, { palette, pattern }),
    setMyLook: (conversation, palette, pattern) => call('PUT', `/api/conversations/${enc(conversation)}/my-look`, { palette, pattern }),
    setWordsHidden: (conversation, on) => call('PUT', `/api/conversations/${enc(conversation)}/words-hidden`, { on }),
    orderPins: (order) => call('PUT', '/api/conversations/pins', { order }),
    setDisappear: (conversation, seconds) => call('PUT', `/api/conversations/${enc(conversation)}/disappear`, { seconds }),
    setMute: (conversation, muted, until) => call('PUT', `/api/conversations/${enc(conversation)}/mute`, until === undefined ? { muted } : { muted, until }),
    setPinned: (conversation, on) => call('PUT', `/api/conversations/${enc(conversation)}/pinned`, { on }),
    setMarkedUnread: (conversation, on) => call('PUT', `/api/conversations/${enc(conversation)}/unread`, { on }),
    setHidden: (conversation, on) => call('PUT', `/api/conversations/${enc(conversation)}/hidden`, { on }),
    clearConversation: (conversation) => call('POST', `/api/conversations/${enc(conversation)}/clear`),
    renameGroup: (conversation, title) => call('PATCH', `/api/conversations/${enc(conversation)}`, { title }),
    leaveGroup: (conversation) => call('DELETE', `/api/conversations/${enc(conversation)}/members/me`),
    removeMember: (conversation, userId, ban) => call('DELETE', `/api/conversations/${enc(conversation)}/members/${enc(userId)}${ban ? '?ban=true' : ''}`),
    setJoinApproval: (conversation, on) => call('PUT', `/api/conversations/${enc(conversation)}/settings`, { joinApproval: on }),
    joinRequests: (conversation) => call('GET', `/api/conversations/${enc(conversation)}/requests`),
    approveRequest: (conversation, userId) => call('POST', `/api/conversations/${enc(conversation)}/requests/${enc(userId)}/approve`),
    declineRequest: (conversation, userId) => call('DELETE', `/api/conversations/${enc(conversation)}/requests/${enc(userId)}`),
    bans: (conversation) => call('GET', `/api/conversations/${enc(conversation)}/bans`),
    unban: (conversation, userId) => call('DELETE', `/api/conversations/${enc(conversation)}/bans/${enc(userId)}`),
    setRole: (conversation, userId, role) => call('PUT', `/api/conversations/${enc(conversation)}/members/${enc(userId)}/role`, { role }),
    handOver: (conversation, userId) => call('POST', `/api/conversations/${enc(conversation)}/leader`, { userId }),
    disband: (conversation) => call('DELETE', `/api/conversations/${enc(conversation)}`),
    askMember: (conversation, userId) => call('POST', `/api/conversations/${enc(conversation)}/members/${enc(userId)}/friend-request`),
    reads: (conversation) => call('GET', `/api/conversations/${enc(conversation)}/reads`),
    setReceipts: (enabled) => call('PATCH', '/api/me/receipts', { enabled }),
    setLanguage: (chosen) => call('PUT', '/api/me/language', { language: chosen }),
    setPalette: (chosen) => call('PUT', '/api/me/palette', { palette: chosen }),
    setPattern: (chosen) => call('PUT', '/api/me/pattern', { pattern: chosen }),
    recall: (conversation, message) => call('DELETE', `/api/conversations/${enc(conversation)}/messages/${enc(message)}`),
    removeMessage: (conversation, message) => call('POST', `/api/conversations/${enc(conversation)}/messages/${enc(message)}/remove`),
    callServers: (about) => call('POST', '/api/calls/relay', about),
    startCall: (conversation, clientId, offer, video) => call('POST', '/api/calls', { conversationId: conversation, clientId, sdp: offer, v: CALL_PROTOCOL, video }),
    callCamera: (id, on) => call('POST', `/api/calls/${enc(id)}/camera`, { on }),
    callScreen: (id, on) => call('POST', `/api/calls/${enc(id)}/screen`, { on }),
    getCall: (id) => call('GET', `/api/calls/${enc(id)}`),
    acceptCall: (id, answer) => call('POST', `/api/calls/${enc(id)}/accept`, { sdp: answer, v: CALL_PROTOCOL }),
    declineCall: (id) => call('POST', `/api/calls/${enc(id)}/decline`),
    hangUp: (id, leaving = false) => call('POST', `/api/calls/${enc(id)}/hangup`, undefined, REQUEST_TIMEOUT_MS, leaving),
    callSdp: (id, type, sdp) => call('POST', `/api/calls/${enc(id)}/sdp`, { type, sdp }),
    callAlive: (id) => call('POST', `/api/calls/${enc(id)}/alive`),
    hideMessage: (conversation, message) => call('PUT', `/api/conversations/${enc(conversation)}/messages/${enc(message)}/hidden`),
    media: (conversation, kind, before, to) => call('GET', `/api/conversations/${enc(conversation)}/media?kind=${kind}${before === undefined ? '' : `&before=${before}`}${to === undefined ? '' : `&to=${enc(to)}`}`),
    copyAttachment: (conversation, from) => call('POST', `/api/conversations/${enc(conversation)}/attachments/copy`, { from }),
    setPoster: (attachment, picture) => call('PUT', `/api/attachments/${enc(attachment)}/poster`, picture),
    search: (conversation, query) => call('GET', `/api/conversations/${enc(conversation)}/search?q=${enc(query)}`),
    pins: (conversation) => call('GET', `/api/conversations/${enc(conversation)}/pins`),
    pin: (conversation, message) => call('PUT', `/api/conversations/${enc(conversation)}/messages/${enc(message)}/pin`),
    unpin: (conversation, message) => call('DELETE', `/api/conversations/${enc(conversation)}/messages/${enc(message)}/pin`),
    react: (conversation, message, emoji) => call('PUT', `/api/conversations/${enc(conversation)}/messages/${enc(message)}/reaction`, typeof emoji === 'string' ? { emoji } : emoji),
    unreact: (conversation, message) => call('DELETE', `/api/conversations/${enc(conversation)}/messages/${enc(message)}/reaction`),
    edit: (conversation, message, body, mentions, mentionsAll) => call('PATCH', `/api/conversations/${enc(conversation)}/messages/${enc(message)}`, { ...(typeof body !== 'string' ? { sealed: body } : { body }), ...(mentions && mentions.length > 0 ? { mentions } : {}), ...(mentionsAll ? { mentionsAll } : {}) }),
    markRead: (conversation, seq) => call('POST', `/api/conversations/${enc(conversation)}/read`, { seq }),
    markDelivered: (conversation, seq) => call('POST', `/api/conversations/${enc(conversation)}/delivered`, { seq }),
  };
}

async function failure(response: Response): Promise<Failure> {
  let code: string | undefined;
  let id: unknown;
  let user: unknown;
  try {
    const body = (await response.json()) as { error?: unknown; id?: unknown; user?: unknown };
    code = body.error as string | undefined;
    ({ id, user } = body);
  } catch { /* no JSON body */ }

  const error: ErrorCode =
    code !== undefined && SERVER_CODES.has(code) ? (code as ErrorCode) :
    response.status === 401 ? 'unauthorized' :
    response.status === 403 ? 'forbidden' :
    response.status === 413 ? 'too_large' :
    response.status >= 500 ? 'server' : 'unknown';

  // To the pages it is "unauthorized" like any session that is over.
  if (response.status === 401 && code === 'ended_by_you' && typeof user === 'string') return { ok: false, status: 401, error, endedByYou: user };
  const retry = Number.parseInt(response.headers.get('Retry-After') ?? '', 10);
  return { ok: false, status: response.status, error, ...(Number.isFinite(retry) ? { retryAfter: retry } : {}), ...(typeof id === 'string' ? { id } : {}) };
}
