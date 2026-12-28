using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Social;

/// <summary>The last message of a conversation as a list previews it: of the chat list, and of a group's list of threads.</summary>
internal static class LastLines
{
    internal sealed class Line
    {
        public required Guid Id { get; init; }
        public required long Seq { get; init; }
        public required string Body { get; init; }
        public string? Sticker { get; init; }
        public required DateTimeOffset CreatedAt { get; init; }
        public required bool Deleted { get; init; }
        public required bool Removed { get; init; }
        public required Guid SenderId { get; init; }
        public required string DisplayName { get; init; }
        public AttachmentKind? Attached { get; init; }
        public required Guid ClientId { get; init; }
        public Guid? ReplyToId { get; init; }
        public int? KeyNumber { get; init; }
        public Guid? DeviceId { get; init; }
        public byte[]? Ciphertext { get; init; }
        public byte[]? Signature { get; init; }
        public int Revision { get; init; }
    }

    /// <summary>The messages of <paramref name="ids"/>, by id. The caller chooses them: which one a person may see is its question.</summary>
    internal static Task<Dictionary<Guid, Line>> Of(GomDbContext db, IReadOnlyCollection<Guid> ids, CancellationToken ct) => (
        from x in db.Messages
        where ids.Contains(x.Id)
        join u in db.Users on x.SenderId equals u.Id
        select new Line
        {
            Id = x.Id, Seq = x.Seq, Body = x.Body.Length > ConversationEndpoints.PreviewChars ? x.Body.Substring(0, ConversationEndpoints.PreviewChars) : x.Body,
            Sticker = x.Sticker, CreatedAt = x.CreatedAt, Deleted = x.DeletedAt != null, Removed = x.RemovedBy != null, SenderId = u.Id, DisplayName = u.DisplayName,
            Attached = db.Attachments.Where(a => a.MessageId == x.Id).OrderBy(a => a.Position).Select(a => (AttachmentKind?)a.Kind).FirstOrDefault(),
            ClientId = x.ClientId, ReplyToId = x.ReplyToId, KeyNumber = x.KeyNumber, DeviceId = x.DeviceId, Ciphertext = x.Ciphertext, Signature = x.Signature, Revision = x.Revision,
        }).ToDictionaryAsync(l => l.Id, ct);

    /// <summary><c>lastMessage</c> as sent; <paramref name="call"/> is the call it is the line of, if it is one.</summary>
    internal static object Json(Line line, object? call = null) => new
    {
        seq = line.Seq, body = line.Body, createdAt = line.CreatedAt, deleted = line.Deleted, removed = line.Removed,
        attachment = line.Attached is { } kind ? Uploads.AttachmentDto.KindName(kind) : null,
        sticker = line.Deleted ? null : line.Sticker,
        sender = new { id = line.SenderId, displayName = line.DisplayName },
        call,
        clientId = line.ClientId,
        // An encrypted message is previewed by the device, which needs all of it to check the signature.
        @sealed = line.Deleted ? null : SealedDto.From(line.KeyNumber, line.DeviceId, line.Ciphertext, line.Signature, line.ReplyToId, line.Revision),
    };
}
