using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>One emoji on one message and the members who chose it, in the order they did.</summary>
public sealed record ReactionDto(string Emoji, IReadOnlyList<PersonDto> Users);

/// <summary>One person's sealed reaction, for a device to open and check.</summary>
public sealed record SealedReactionDto(PersonDto User, int KeyNumber, Guid Device, byte[] Sealed, byte[] Signature);

/// <summary>The reactions on one message: the readable ones by emoji, the sealed ones by person. Null where there are none.</summary>
public sealed record MessageReactions(IReadOnlyList<ReactionDto>? Readable, IReadOnlyList<SealedReactionDto>? Sealed);

/// <summary>Reactions: a short fixed set, one per person per message. In an encrypted chat which one is sealed.</summary>
public static class Reactions
{
    public static readonly IReadOnlyList<string> Allowed = ["👍", "❤️", "😆", "😮", "😢", "😡"];

    /// <summary>A sealed one: a nonce, the emoji filled out to 16 bytes so that all are the same length, and the tag; and its signature.</summary>
    public const int SealedBytes = 12 + 16 + 16, SignatureBytes = 64;

    /// <summary>
    /// The reactions of these messages of one conversation. Only people still in the conversation are shown: someone who left or was
    /// removed takes their reaction with them. Two queries, however many messages.
    /// </summary>
    public static async Task<Dictionary<Guid, MessageReactions>> For(GomDbContext db, Guid conversation, IEnumerable<Guid> messageIds, CancellationToken ct)
    {
        var ids = messageIds.Distinct().ToList();
        if (ids.Count == 0) return [];
        var rows = await (from r in db.Reactions.AsNoTracking() where ids.Contains(r.MessageId)
                          join m in db.Members on r.UserId equals m.UserId where m.ConversationId == conversation
                          join u in db.Users on r.UserId equals u.Id
                          orderby r.CreatedAt, u.Id
                          select new { r.MessageId, r.Emoji, UserId = u.Id, u.DisplayName }).ToListAsync(ct);
        var sealedRows = await (from r in db.SealedReactions.AsNoTracking() where ids.Contains(r.MessageId)
                                join m in db.Members on r.UserId equals m.UserId where m.ConversationId == conversation
                                join u in db.Users on r.UserId equals u.Id
                                orderby r.CreatedAt, u.Id
                                select new { Reaction = r, u.DisplayName }).ToListAsync(ct);
        var readable = rows.GroupBy(r => r.MessageId).ToDictionary(g => g.Key, g => (IReadOnlyList<ReactionDto>)g.GroupBy(r => r.Emoji)
            .Select(e => new ReactionDto(e.Key, e.Select(r => new PersonDto(r.UserId, r.DisplayName)).ToList())).ToList());
        var sealedOnes = sealedRows.GroupBy(r => r.Reaction.MessageId).ToDictionary(g => g.Key, g => (IReadOnlyList<SealedReactionDto>)g
            .Select(r => new SealedReactionDto(new PersonDto(r.Reaction.UserId, r.DisplayName), r.Reaction.KeyNumber, r.Reaction.DeviceId, r.Reaction.Sealed, r.Reaction.Signature)).ToList());
        return readable.Keys.Union(sealedOnes.Keys).ToDictionary(id => id, id => new MessageReactions(readable.GetValueOrDefault(id), sealedOnes.GetValueOrDefault(id)));
    }
}
