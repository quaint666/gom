using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using System.Globalization;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Chat;

/// <summary>What a person reads of a conversation: its history, a search in it, its pins, and how far they have read.</summary>
public static class MessageReading
{
    public sealed record ReadRequest(long? Seq);

    public static void MapMessageReading(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/conversations/{id:guid}").RequireAuthorization();
        api.MapGet("/messages", History);
        api.MapGet("/search", Search);
        api.MapPost("/read", MarkRead);
        api.MapPost("/delivered", MarkDelivered);
        api.MapGet("/pins", ListPins);
    }

    // ---- search

    /// <summary>Most results one search returns; the newest come first.</summary>
    public const int SearchLimit = 30;

    /// <summary>The most messages one jump back loads at once (what 40 pages of 50 reached before).</summary>
    private const int JumpMost = 2000;
    public const int SearchMaxChars = 100;

    /// <summary>
    /// Finds messages of one conversation that contain every word, in any order, ignoring capitals and accents ("pho ha noi" finds
    /// "Phở ở Hà Nội"). Only what this person can see: after they joined, not taken back, not deleted for themself. The
    /// database has a trigram index on the text for this (migration `Initial`).
    /// </summary>
    private static async Task<IResult> Search(Guid id, string? q, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        var words = SearchWords(q);
        if (words is null) return Error(StatusCodes.Status400BadRequest, "invalid_query");
        var found = Containing(db.Messages.AsNoTracking().Where(m => m.ConversationId == id && m.Seq > access.SeesAfter), words, db, me);
        return await SearchResults(found, newestFirst: q => q.OrderByDescending(r => r.Message.Seq), db, ct);
    }

    /// <summary>The words of a search, or null when there are none or too many characters. A control character (a NUL would make PostgreSQL refuse the query) counts as a space.</summary>
    private static string[]? SearchWords(string? q)
    {
        var text = new string((q ?? "").Select(c => char.IsControl(c) ? ' ' : c).ToArray()).Trim();
        if (text.Length == 0 || new StringInfo(text).LengthInTextElements > SearchMaxChars) return null;
        return text.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    }

    /// <summary>Messages with words in them (not notices, not taken back, not hidden by this person) that contain every one of the words.</summary>
    private static IQueryable<Message> Containing(IQueryable<Message> messages, string[] words, GomDbContext db, Guid me)
    {
        var found = messages.Where(m => m.DeletedAt == null && m.Notice == null && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id));
        foreach (var word in words)
        {
            // % _ and \ typed by a person are ordinary characters.
            var pattern = "%" + word.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
            // gom_unaccent, not unaccent: the same, but declared immutable, so the trigram index on it can find the words.
            found = found.Where(m => EF.Functions.ILike(GomDbContext.Unaccent(m.Body), GomDbContext.Unaccent(pattern), "\\"));
        }
        return found;
    }

    /// <summary>One message found and who said it. Set by name, not built by a constructor, so the database can order by its parts.</summary>
    private sealed class Found
    {
        public required Message Message { get; init; }
        public required Guid SenderId { get; init; }
        public required string SenderName { get; init; }
    }

    /// <summary>The first <see cref="SearchLimit"/> found, in the given order, with who said each and its files.</summary>
    private static async Task<IResult> SearchResults(IQueryable<Message> found, Func<IQueryable<Found>, IQueryable<Found>> newestFirst, GomDbContext db, CancellationToken ct)
    {
        var rows = await newestFirst(
            from m in found
            join u in db.Users on m.SenderId equals u.Id
            select new Found { Message = m, SenderId = u.Id, SenderName = u.DisplayName }).Take(SearchLimit).ToListAsync(ct);
        var withFiles = await MessageAttachments.For(db, rows.Select(r => r.Message.Id), ct);
        return Results.Ok(new { results = rows.Select(r => MessageDto.From(r.Message, new PersonDto(r.SenderId, r.SenderName), null, null, withFiles.GetValueOrDefault(r.Message.Id))) });
    }

    // ---- pins

    /// <summary>The pinned messages this person can see, newest pin first. A pin of something they hid, or that was said before they joined, is not shown to them.</summary>
    private static async Task<IResult> ListPins(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        var rows = await (
            from p in db.Pins.AsNoTracking()
            where p.ConversationId == id
            join m in db.Messages on p.MessageId equals m.Id
            where m.Seq > access.SeesAfter && m.DeletedAt == null && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id)
            join u in db.Users on m.SenderId equals u.Id
            orderby p.CreatedAt descending
            select new { Message = m, u.Id, u.DisplayName }).ToListAsync(ct);
        var withFiles = await MessageAttachments.For(db, rows.Select(r => r.Message.Id), ct);
        return Results.Ok(new { pins = rows.Select(r => MessageDto.From(r.Message, new PersonDto(r.Id, r.DisplayName), null, null, withFiles.GetValueOrDefault(r.Message.Id))) });
    }

    // ---- history

    private static async Task<IResult> History(Guid id, long? before, int? limit, Guid? to, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();

        // "limit=abc" is a 400 (the framework refuses what does not bind), not a quiet 50.
        var take = Math.Clamp(limit ?? 50, 1, 100);
        // A jump back to a message (a quote, a pin, a search result): everything from it up to `before` in one page, so the thread
        // stays one unbroken run and the page is drawn once. There are at most before - seq messages from it on, so taking that many
        // reaches it. Further back than JumpMost, or a message not here to see: the usual page.
        if (to is { } target && before is { } upTo)
        {
            var at = await db.Messages.Where(m => m.Id == target && m.ConversationId == id && m.Seq > access.SeesAfter && m.Seq < upTo)
                .Select(m => (long?)m.Seq).SingleOrDefaultAsync(ct);
            if (at is { } seq && upTo - seq <= JumpMost) take = Math.Max(take, (int)(upTo - seq));
        }
        var rows = await (
            from m in db.Messages.AsNoTracking()
            where m.ConversationId == id && m.Seq > access.SeesAfter && (before == null || m.Seq < before)
                && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id)
            orderby m.Seq descending
            join u in db.Users on m.SenderId equals u.Id
            select new { Message = m, u.Id, u.DisplayName }).Take(take + 1).ToListAsync(ct);

        var page = rows.Take(take).ToList();
        var replies = await Replies.For(db, page.Select(r => r.Message), me, access.SeesAfter, ct);
        var reactions = await Reactions.For(db, id, page.Where(r => r.Message.DeletedAt == null).Select(r => r.Message.Id), ct);
        var withFiles = await MessageAttachments.For(db, page.Where(r => r.Message.DeletedAt == null).Select(r => r.Message.Id), ct);
        return Results.Ok(new
        {
            messages = page.Select(r => MessageDto.From(r.Message, new PersonDto(r.Id, r.DisplayName), replies.GetValueOrDefault(r.Message.Id), reactions.GetValueOrDefault(r.Message.Id), withFiles.GetValueOrDefault(r.Message.Id))),
            hasMore = rows.Count > take,
            // Where the stream stands, so a device can ask for "everything after this" from here on.
            lastSeq = await db.Conversations.Where(c => c.Id == id).Select(c => c.LastSeq).SingleAsync(ct),
        });
    }

    // ---- delivered

    /// <summary>A device of this person says it has the conversation up to here: an open page, or the browser taking a notification.</summary>
    private static async Task<IResult> MarkDelivered(Guid id, ReadRequest request, HttpContext http, GomDbContext db, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Access.Of(db, id, me, ct) is not { } access) return Results.NotFound();
        if (request.Seq is null or < 0) return Error(StatusCodes.Status400BadRequest, "invalid_seq");

        // Forward only, and never past the newest message.
        var newest = await db.Conversations.Where(c => c.Id == id).Select(c => c.LastSeq).SingleAsync(ct);
        var target = Math.Min(request.Seq.Value, newest);
        var moved = await db.Members.Where(m => m.ConversationId == id && m.UserId == me && m.DeliveredSeq < target)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.DeliveredSeq, target), ct);
        // Whose devices have the announcements would name everyone in them, as who read them would.
        if (moved > 0 && access.Kind != ConversationKind.Announce) await live.DeliveredChangedAsync(db, id, me, target);
        return Results.NoContent();
    }

    // ---- read position

    private static async Task<IResult> MarkRead(Guid id, ReadRequest request, HttpContext http, GomDbContext db, LiveDelivery live,
        Push.NotifiedApps notified, Push.PushQueue push, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Access.Of(db, id, me, ct) is null) return Results.NotFound();
        if (request.Seq is null or < 0) return Error(StatusCodes.Status400BadRequest, "invalid_seq");

        // Forward only, and never past the newest message.
        var newest = await db.Conversations.Where(c => c.Id == id).Select(c => c.LastSeq).SingleAsync(ct);
        var target = Math.Min(request.Seq.Value, newest);
        var moved = await db.Members.Where(m => m.ConversationId == id && m.UserId == me && m.LastReadSeq < target)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.LastReadSeq, target), ct);
        if (moved > 0)   // only when it actually moved
        {
            ReadOnOwnDevices(me, id, target, GomClaims.Session(http.User), live, notified, push);
            await live.ReadChangedAsync(db, id, me, target);
        }
        // Opening it is reading it: a "mark as unread" is done with, on every device.
        if (await db.Members.Where(m => m.ConversationId == id && m.UserId == me && m.MarkedUnread).ExecuteUpdateAsync(s => s.SetProperty(m => m.MarkedUnread, false), ct) > 0)
            live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    /// <summary>After the commit that moved a person's read position: their open pages and apps are told, and phones woken for this
    /// chat close its notification (NOT-19). <paramref name="session"/> is the one that read it, which has nothing to be told.</summary>
    internal static void ReadOnOwnDevices(Guid me, Guid conversation, long seq, Guid session, Live.LiveDelivery live, Push.NotifiedApps notified,
        Push.PushQueue push)
    {
        live.ReadByMe(me, conversation, seq);
        var apps = notified.Take(me, conversation, session);
        if (apps.Length > 0) push.Enqueue(new Push.PushJob(conversation, seq, me, "", 0, 0, ReadOn: apps));
    }
}
