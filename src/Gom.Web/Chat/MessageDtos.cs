using Gom.Web.Data;
using Gom.Web.Uploads;

namespace Gom.Web.Chat;

/// <summary>Who wrote a message: a name and an opaque id, never the Gom ID (members who are not friends do not see each other's).</summary>
public sealed record PersonDto(Guid Id, string DisplayName);

/// <summary>
/// An encrypted message as it was sent: only the devices in the chat can open it, and each checks the signature before showing it.
/// </summary>
public sealed record SealedDto(int KeyNumber, Guid Device, byte[] Ciphertext, byte[] Signature, Guid? ReplyTo = null, int Revision = 0)
{
    internal static SealedDto? From(int? keyNumber, Guid? device, byte[]? ciphertext, byte[]? signature, Guid? replyTo, int revision) =>
        ciphertext is null ? null : new(keyNumber!.Value, device!.Value, ciphertext, signature!, replyTo, revision);
}

/// <summary>A message as the page and the app receive it.</summary>
public sealed record MessageDto(Guid Id, long Seq, Guid ConversationId, Guid ClientId, PersonDto Sender, string Body, DateTimeOffset CreatedAt, bool Deleted = false, ReplyDto? Reply = null, IReadOnlyList<ReactionDto>? Reactions = null, DateTimeOffset? EditedAt = null, IReadOnlyList<AttachmentDto>? Attachments = null, NoticeDto? Notice = null, string? Sticker = null, DateTimeOffset? ExpiresAt = null, IReadOnlyList<Guid>? Mentions = null, bool MentionsAll = false, bool Removed = false, SealedDto? Sealed = null, IReadOnlyList<SealedReactionDto>? SealedReactions = null)
{
    internal static MessageDto From(Message m, PersonDto sender, ReplyDto? reply = null, MessageReactions? reactions = null, MessageExtras? extras = null) =>
        new(m.Id, m.Seq, m.ConversationId, m.ClientId, sender, m.Notice is null ? m.Body : "", m.CreatedAt, m.DeletedAt != null, reply, m.DeletedAt != null ? null : reactions?.Readable, m.DeletedAt != null ? null : m.EditedAt,
            m.DeletedAt != null ? null : extras?.Attachments, extras?.Notice, m.DeletedAt != null ? null : m.Sticker, m.ExpiresAt,
            m.DeletedAt != null || m.Mentions.Length == 0 ? null : m.Mentions, m.DeletedAt == null && m.MentionsAll, m.RemovedBy != null,
            m.DeletedAt != null ? null : SealedDto.From(m.KeyNumber, m.DeviceId, m.Ciphertext, m.Signature, m.ReplyToId, m.Revision),
            m.DeletedAt != null ? null : reactions?.Sealed);
}
