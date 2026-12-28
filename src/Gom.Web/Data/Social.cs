namespace Gom.Web.Data;

public enum FriendStatus { Pending, Accepted }

/// <summary>
/// One row per pair of people. The pair is stored in a fixed order (<see cref="UserLow"/> sorts before <see cref="UserHigh"/>)
/// so "A asks B" and "B asks A" can never be two rows.
/// </summary>
public class Friendship
{
    public Guid UserLow { get; set; }
    public Guid UserHigh { get; set; }
    /// <summary>Who sent the request: one of the two.</summary>
    public Guid RequestedBy { get; set; }
    public FriendStatus Status { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? AcceptedAt { get; set; }

    /// <summary>Puts a pair in the stored order. Postgres compares uuids byte by byte, which is the same as comparing their lowercase hex text.</summary>
    public static (Guid Low, Guid High) Order(Guid a, Guid b) =>
        string.CompareOrdinal(a.ToString(), b.ToString()) < 0 ? (a, b) : (b, a);
}

/// <summary>The blocker no longer hears from the blocked person: no friend request, no one-to-one message.</summary>
public class Block
{
    public Guid BlockerId { get; set; }
    public Guid BlockedId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>One-to-one, a group, a thread beside a group (<see cref="Social.Threads"/>), or the announcement channel (one in all: the owner writes, everyone reads; see <see cref="Chat.Announcements"/>). Stored in lower case, at most 10 characters.</summary>
public enum ConversationKind { Direct, Group, Announce, Thread }

public class Conversation
{
    public Guid Id { get; set; }
    public ConversationKind Kind { get; set; }
    /// <summary>For a one-to-one conversation, "low:high" of the two user ids, so a pair has at most one. Null for a group.</summary>
    public string? DirectKey { get; set; }
    /// <summary>A group's name. Null for a one-to-one conversation (the other person's name is shown).</summary>
    public string? Title { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>The sequence number of the newest message; bumped in the same transaction as the insert.</summary>
    public long LastSeq { get; set; }
    /// <summary>When the newest message arrived; null before the first. Orders the list without a scan.</summary>
    public DateTimeOffset? LastMessageAt { get; set; }
    /// <summary>On: someone adding a person to a group needs the leader or a deputy to approve it (the leader and deputies add directly).</summary>
    public bool JoinApproval { get; set; }
    /// <summary>
    /// The conversation's own colour and background, the same for everyone in it (codes from <see cref="Chat.Appearance"/>); null: each
    /// person sees their own.
    /// </summary>
    public string? Palette { get; set; }
    public string? Pattern { get; set; }
    /// <summary>
    /// Disappearing messages: how long a message sent now lasts, in seconds (one of <see cref="Chat.Disappearing.Choices"/>); null: for
    /// good. Each message keeps the deadline it was sent with (<see cref="Message.ExpiresAt"/>), so a change counts from then on.
    /// </summary>
    public int? DisappearSeconds { get; set; }
    /// <summary>A group's picture (its file is in the blob store under this id, as a profile picture's is); null: its initials.</summary>
    public Guid? AvatarId { get; set; }
    /// <summary>
    /// When a group was closed (disbanded, or its last leader left it, or the owner deleted it empty): nobody is in it any more and
    /// sends to it are refused; its messages, files and the row itself are taken out afterwards, by <see cref="Social.GroupPurger"/>
    /// (also after a restart). Null: an open conversation.
    /// </summary>
    public DateTimeOffset? ClosedAt { get; set; }
    /// <summary>A thread's group; null for every other kind.</summary>
    public Guid? ParentId { get; set; }
    /// <summary>The message of the group a thread was started from, or null. No key to it: the message may go and the thread stays.</summary>
    public Guid? RootMessageId { get; set; }
    /// <summary>A thread somebody closed: it is read-only until reopened. Not <see cref="ClosedAt"/>, which ends a conversation.</summary>
    public DateTimeOffset? ThreadClosedAt { get; set; }
}

/// <summary>What a member may do in a group. A one-to-one chat has only plain members.</summary>
public enum GroupRole { Member = 0, Deputy = 1, Leader = 2 }

public class ConversationMember
{
    public Guid ConversationId { get; set; }
    public Guid UserId { get; set; }
    public DateTimeOffset JoinedAt { get; set; }
    /// <summary>How far this member has read: one number per member, however many messages it covers.</summary>
    public long LastReadSeq { get; set; }
    /// <summary>The conversation's counter when this member joined: they see only what comes after. Zero for a one-to-one chat.</summary>
    public long JoinedSeq { get; set; }
    /// <summary>The chat's key number when this member joined: they are given no key step up to it. Zero where there were no keys.</summary>
    public int JoinedKey { get; set; }
    /// <summary>A step of the group's keys has listed them since they joined: they may start the keys again (E2E-100).</summary>
    public bool Listed { get; set; }
    /// <summary>The creator of a group is its leader (one per group); the leader names deputies. See docs/decisions.md.</summary>
    public GroupRole Role { get; set; }
    /// <summary>This person muted the conversation until they turn it back on: it keeps its unread count but is quiet (no push, a grey badge). Theirs alone.</summary>
    public bool Muted { get; set; }
    /// <summary>Muted for a while instead: quiet until this time, then loud again by itself. Never set together with <see cref="Muted"/>.</summary>
    public DateTimeOffset? MutedUntil { get; set; }
    /// <summary>Pinned to the top of this person's list, in the order they arranged (<see cref="PinOrder"/>). Theirs alone.</summary>
    public DateTimeOffset? PinnedAt { get; set; }
    /// <summary>Its place among the pins, smallest first; a new pin takes the end. Means nothing while not pinned.</summary>
    public int PinOrder { get; set; }
    /// <summary>
    /// The last step of the stream one of this person's devices has said it received: the sender's "delivered". Moved only by that,
    /// never by reading, so it tells nothing the read receipts switch hides.
    /// </summary>
    public long DeliveredSeq { get; set; }
    /// <summary>This person's own colour and background for the conversation, over the shared ones (null: follow those). Theirs alone.</summary>
    public string? OwnPalette { get; set; }
    public string? OwnPattern { get; set; }
    /// <summary>Their card of it on the first screen shows no words of the messages.</summary>
    public bool WordsHidden { get; set; }
    /// <summary>This person marked it unread to come back to it. Their read position does not move (others would see it go back); reading clears it.</summary>
    public bool MarkedUnread { get; set; }
    /// <summary>Hidden from this person's list until something newer than this number is said. Theirs alone.</summary>
    public long? HiddenSeq { get; set; }
    /// <summary>This person deleted the conversation for themself up to here: like <see cref="JoinedSeq"/>, they see only what comes after.</summary>
    public long ClearedSeq { get; set; }
}

/// <summary>
/// What a notice in a thread says happened. A notice is a line in the conversation, not something a person wrote.
/// <see cref="FilesTrimmed"/> and <see cref="MessagesTrimmed"/>: the owner trimmed pictures and files, or messages, sent before a date
/// (the date is the notice's body).
/// </summary>
public enum NoticeKind { Added = 1, Removed = 2, Left = 3, Renamed = 4, FilesTrimmed = 5, MessagesTrimmed = 6, Restyled = 7, Call = 8, Disappearing = 9, Pictured = 10, Talk = 11 }

public enum CallState { Ringing = 1, Active = 2, Ended = 3 }

/// <summary>
/// How a call ended. <see cref="Missed"/>: nobody answered in time, or the caller hung up first. <see cref="Busy"/>: the person called
/// was in another call (a missed call for them). <see cref="Failed"/>: it could not go on (the server lost what was needed to set it
/// up, or the two stopped being friends while it rang).
/// </summary>
public enum CallOutcome { Completed = 1, Missed = 2, Declined = 3, Busy = 4, Failed = 5 }

/// <summary>
/// A one-to-one voice call between friends: who, when, how long, how it ended (docs/voice-calls.md, decision 13). Never the audio,
/// and never what the phones said to set it up (their addresses): that stays in memory (<see cref="Chat.CallRelay"/>).
/// </summary>
public class Call
{
    public Guid Id { get; set; }
    public Guid ConversationId { get; set; }
    public Guid CallerId { get; set; }
    public Guid CalleeId { get; set; }
    /// <summary>The caller's device: only it takes part.</summary>
    public Guid CallerSessionId { get; set; }
    /// <summary>Chosen by the caller's device, so a retried start is the same call.</summary>
    public Guid ClientId { get; set; }
    /// <summary>The call protocol the caller spoke (<see cref="Chat.CallEndpoints.ProtocolVersion"/>).</summary>
    public int Version { get; set; }
    /// <summary>The first offer carried a picture as well as sound, so every later offer and answer does, and cameras may go on.</summary>
    public bool VideoSlot { get; set; }
    /// <summary>A camera has been on: from the start for a video call, else from when one was first turned on. The line then says video.</summary>
    public bool Video { get; set; }
    /// <summary>The first offer carried a screen stream as well as the camera's, so every later offer and answer does, and a screen may be shared.</summary>
    public bool ScreenSlot { get; set; }
    public CallState State { get; set; }
    public CallOutcome? Outcome { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>Which of the callee's devices answered: the only one of theirs that takes part.</summary>
    public Guid? AnswerSessionId { get; set; }
    public DateTimeOffset? AnsweredAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    /// <summary>When each side last said it is still there, during the call; long silence ends it.</summary>
    public DateTimeOffset? CallerSeenAt { get; set; }
    public DateTimeOffset? CalleeSeenAt { get; set; }
    /// <summary>The line in the chat, written when the call ends.</summary>
    public Guid? MessageId { get; set; }
}

/// <summary>Someone in a call that has not ended: one row per person, so nobody is in two calls at once (the key decides, atomically).</summary>
public class CallParty
{
    public Guid UserId { get; set; }
    public Guid CallId { get; set; }
}

/// <summary>An audio room of a group (docs/threads-and-rooms.md). Who is in it is <see cref="RoomParty"/>.</summary>
public class AudioRoom
{
    public Guid Id { get; set; }
    public Guid GroupId { get; set; }
    public required string Name { get; set; }
    /// <summary>Who made it. Not a database key: the room stays when they leave.</summary>
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>Who is sharing their screen in it, one at a time.</summary>
    public Guid? SharingUserId { get; set; }
    /// <summary>The line in the group's chat for the talk going on; null while nobody is talking.</summary>
    public Guid? TalkLineId { get; set; }
    /// <summary>When the group was last notified that talk began here.</summary>
    public DateTimeOffset? ToldAt { get; set; }
}

/// <summary>One person in one room, on one device: the key is the person, so nobody is in two.</summary>
public class RoomParty
{
    public Guid UserId { get; set; }
    public Guid RoomId { get; set; }
    public Guid SessionId { get; set; }
    public DateTimeOffset JoinedAt { get; set; }
    /// <summary>When the device last said it is there.</summary>
    public DateTimeOffset SeenAt { get; set; }
    public bool Muted { get; set; }
    /// <summary>Since when nobody else has been in the room; null while someone is.</summary>
    public DateTimeOffset? AloneSince { get; set; }
}

/// <summary>The materialized state of one message. The event stream (<see cref="MessageEvent"/>) is what clients follow.</summary>
public class Message
{
    public Guid Id { get; set; }
    public Guid ConversationId { get; set; }
    /// <summary>The conversation sequence number of the event that created it. Orders history.</summary>
    public long Seq { get; set; }
    public Guid SenderId { get; set; }
    /// <summary>Chosen by the sender's device; with the sender it makes a send safe to retry.</summary>
    public Guid ClientId { get; set; }
    /// <summary>
    /// The message this one answers, in the same conversation. Null when it answers nothing. Not a database key: the owner may trim
    /// the answered message and keep the answer, which then shows that the quoted message is no longer there.
    /// </summary>
    public Guid? ReplyToId { get; set; }
    public string Body { get; set; } = "";
    /// <summary>
    /// Set for an encrypted message: the chat's key number it was sealed under. It stays when the message is taken back, so that
    /// Gom can tell it has stored encrypted messages.
    /// </summary>
    public int? KeyNumber { get; set; }
    /// <summary>The encryption device that sent it and signed it.</summary>
    public Guid? DeviceId { get; set; }
    /// <summary>What was said, sealed on the sender's device; then <see cref="Body"/> is empty. Erased when the message is taken back.</summary>
    public byte[]? Ciphertext { get; set; }
    public byte[]? Signature { get; set; }
    /// <summary>How many times an encrypted message was edited: signed with it, so a device can tell an older one (E2E-41).</summary>
    public int Revision { get; set; }
    /// <summary>Set when the message is one sticker (its code, from <see cref="Chat.Stickers"/>); then it has no words and no files.</summary>
    public string? Sticker { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? DeletedAt { get; set; }
    /// <summary>Set with <see cref="DeletedAt"/> when someone else removed it (a group's leader, the owner); null when its sender took it back.</summary>
    public Guid? RemovedBy { get; set; }
    /// <summary>When its words were last changed by the sender; null if never. The old words are not kept.</summary>
    public DateTimeOffset? EditedAt { get; set; }
    /// <summary>Set when this is a notice ("Bảo added Mai to the group"), not a message: <see cref="SenderId"/> is who did it.</summary>
    public NoticeKind? Notice { get; set; }
    /// <summary>The person a notice is about (who was added or removed).</summary>
    public Guid? NoticeTargetId { get; set; }
    /// <summary>When it is deleted for good (sent in a conversation with disappearing messages on); null: kept.</summary>
    public DateTimeOffset? ExpiresAt { get; set; }
    /// <summary>The members it mentions (see <see cref="Chat.Mentions"/>). Not a database key: the person may have left the group since.</summary>
    public Guid[] Mentions { get; set; } = [];
    /// <summary>It says "@all": it mentions everyone in the group.</summary>
    public bool MentionsAll { get; set; }
}

public enum EventKind { Created, Deleted, Updated }

/// <summary>One step in a conversation's ordered stream. A device that was away asks for "everything after seq N".</summary>
public class MessageEvent
{
    public Guid ConversationId { get; set; }
    public long Seq { get; set; }
    public EventKind Kind { get; set; }
    public Guid MessageId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>One person's own "delete for me": the message stays for everyone else. It is hidden from this person's history, sync and list.</summary>
public class MessageHide
{
    public Guid UserId { get; set; }
    public Guid MessageId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>A message pinned to the top of a conversation, for everyone in it. At most a few per conversation.</summary>
public class MessagePin
{
    public Guid ConversationId { get; set; }
    public Guid MessageId { get; set; }
    public Guid PinnedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>One person's reaction to one message: at most one each, changed by choosing another.</summary>
public class MessageReaction
{
    public Guid MessageId { get; set; }
    public Guid UserId { get; set; }
    public string Emoji { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>
/// One person's reaction in an encrypted chat: which emoji is sealed and signed on their device, so the server holds only that they
/// reacted. It replaces their readable one, and the other way round never happens.
/// </summary>
public class SealedReaction
{
    public Guid MessageId { get; set; }
    public Guid UserId { get; set; }
    /// <summary>The encryption device that sealed and signed it, and under which key number.</summary>
    public Guid DeviceId { get; set; }
    public int KeyNumber { get; set; }
    public byte[] Sealed { get; set; } = [];
    public byte[] Signature { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>A member's wish to add one of their friends to a group that asks for approval, waiting for the leader or a deputy.</summary>
public class JoinRequest
{
    public Guid ConversationId { get; set; }
    public Guid UserId { get; set; }
    public Guid RequestedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Someone the leader or a deputy removed and does not want back: nobody can add them until the leader lifts it.</summary>
public class GroupBan
{
    public Guid ConversationId { get; set; }
    public Guid UserId { get; set; }
    public Guid BannedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>
/// A pack of stickers someone made from their own pictures (<see cref="Chat.StickerPacks"/>). It is in the maker's picker, in the picker of
/// whoever saved it (<see cref="StickerPackSaved"/>) and, when the owner made it <see cref="Standard"/>, in everyone's after Gom's own.
/// </summary>
public class StickerPack
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    /// <summary>Who made it; null for a pack made while only the owner could (the owner's own).</summary>
    public Guid? MakerId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>The maker took it out of everyone's picker; stickers of it already sent still show.</summary>
    public DateTimeOffset? DeletedAt { get; set; }
    /// <summary>The owner removed it entirely: its pictures are no longer served, and sent ones say they were removed.</summary>
    public DateTimeOffset? RemovedAt { get; set; }
    /// <summary>In everyone's picker (the owner's choice), unless they hid it (<see cref="StickerPackHidden"/>).</summary>
    public bool Standard { get; set; }
}

/// <summary>A pack someone saved, from a message that showed it: it is in their picker.</summary>
public class StickerPackSaved
{
    public Guid PackId { get; set; }
    public Guid UserId { get; set; }
    public DateTimeOffset SavedAt { get; set; }
}

/// <summary>A standard pack someone hid from their own picker.</summary>
public class StickerPackHidden
{
    public Guid PackId { get; set; }
    public Guid UserId { get; set; }
}

/// <summary>One sticker of a pack: its picture is in the blob store under its id, as kept (a WebP, or a moving GIF or WebP as sent).</summary>
public class CustomSticker
{
    public Guid Id { get; set; }
    public Guid PackId { get; set; }
    /// <summary>Its place in the pack: the order they were added.</summary>
    public int Position { get; set; }
    public string ContentType { get; set; } = "";
    /// <summary>The stored picture's bytes, counted in its maker's day (0 for one added before this was kept).</summary>
    public long Size { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>Taken out of the picker; one already sent still shows.</summary>
    public DateTimeOffset? DeletedAt { get; set; }
}
