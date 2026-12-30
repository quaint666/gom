using System.Globalization;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>What a message quotes of the one it answers. With no sender and no snippet, the quoted message is not there for this reader. A quoted sticker comes as its code; `Attachment` is the kind of the quoted
/// message's first picture, video or file, so a quote of one with no words can say what it was.</summary>
public sealed record ReplyDto(Guid Id, PersonDto? Sender, string? Snippet, string? Sticker = null, string? Attachment = null, Guid? ClientId = null, SealedDto? Sealed = null);

/// <summary>Works out the quote shown above a reply, for one reader.</summary>
public static class Replies
{
    /// <summary>How many characters of the quoted message are kept (as a person counts them).</summary>
    public const int SnippetChars = 100;

    /// <summary>
    /// The quote of one message with everything in it, for a live event: <c>LiveDelivery</c> empties it for each member who may not
    /// see it. Never built as one person sees it, or what they may not see is taken from everyone.
    /// </summary>
    public static async Task<ReplyDto?> ForDelivery(GomDbContext db, Message message, CancellationToken ct) =>
        (await For(db, [message], Guid.Empty, 0, ct)).GetValueOrDefault(message.Id);

    /// <summary>
    /// The quote of each reply among these messages, for a reader who sees only what came after <paramref name="readerSeesAfter"/> (they joined, or deleted the conversation for themself, then). A quoted
    /// message from before they joined, taken back, or deleted by the reader for themself, shows nothing of its words or its writer.
    /// Two queries, however many replies.
    /// </summary>
    public static async Task<Dictionary<Guid, ReplyDto>> For(GomDbContext db, IEnumerable<Message> messages, Guid reader, long readerSeesAfter, CancellationToken ct)
    {
        var replies = messages.Where(m => m.ReplyToId is not null && m.DeletedAt is null).ToList();
        if (replies.Count == 0) return [];
        var wanted = replies.Select(m => m.ReplyToId!.Value).Distinct().ToList();
        var parents = await (from p in db.Messages.AsNoTracking() where wanted.Contains(p.Id)
                             join u in db.Users on p.SenderId equals u.Id
                             select new { p.Id, p.Seq, p.Body, p.Sticker, p.DeletedAt, p.ClientId, p.ReplyToId, p.KeyNumber, p.DeviceId, p.Ciphertext, p.Signature, p.Revision, Sender = new PersonDto(u.Id, u.DisplayName),
                                 Attached = db.Attachments.Where(a => a.MessageId == p.Id).OrderBy(a => a.Position).Select(a => (AttachmentKind?)a.Kind).FirstOrDefault() }).ToDictionaryAsync(p => p.Id, ct);

        var mine = (await db.Hides.AsNoTracking().Where(h => h.UserId == reader && wanted.Contains(h.MessageId)).Select(h => h.MessageId).ToListAsync(ct)).ToHashSet();

        return replies.ToDictionary(m => m.Id, m =>
        {
            var id = m.ReplyToId!.Value;
            if (!parents.TryGetValue(id, out var p) || p.DeletedAt is not null || p.Seq <= readerSeesAfter || mine.Contains(id)) return Hidden(id);
            return new ReplyDto(id, p.Sender, Snippet(p.Body), p.Sticker, p.Attached is { } kind ? Uploads.AttachmentDto.KindName(kind) : null,
                // An encrypted message has no words here: the reader's device cuts the quote from what it opens, so it needs all of it.
                p.ClientId, SealedDto.From(p.KeyNumber, p.DeviceId, p.Ciphertext, p.Signature, p.ReplyToId, p.Revision));
        });
    }

    public static ReplyDto Hidden(Guid id) => new(id, null, null);

    /// <summary>The first <see cref="SnippetChars"/> characters, as a person counts them: a quote, and the words in a notification.</summary>
    public static string Snippet(string body)
    {
        var info = new StringInfo(body);
        return info.LengthInTextElements <= SnippetChars ? body : info.SubstringByTextElements(0, SnippetChars);
    }
}
