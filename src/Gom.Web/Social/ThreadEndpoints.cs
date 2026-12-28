using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Social;

/// <summary>Starting a group's threads, listing them, and closing and reopening one (docs/requirements.md, THR).</summary>
public static class ThreadEndpoints
{
    public sealed record StartRequest(string? Name, Guid? RootMessageId);
    public sealed record ClosedRequest(bool? On);

    /// <summary>The most unread messages a thread's count goes to.</summary>
    private const int UnreadMost = 100;

    public static void MapThreads(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/conversations/{id:guid}").RequireAuthorization();
        api.MapGet("/threads", List);
        api.MapPost("/threads", Start);
        api.MapPut("/closed", SetClosed);
    }

    private static Task<int> OpenThreads(GomDbContext db, Guid group, CancellationToken ct) =>
        db.Conversations.CountAsync(c => c.ParentId == group && c.ThreadClosedAt == null, ct);

    private static async Task<IResult> Start(Guid id, StartRequest request, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live,
        IOptions<ChatOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.Kind != ConversationKind.Group) return Error(StatusCodes.Status400BadRequest, "not_a_group");
        var name = request.Name is null ? null : DisplayName.Normalize(request.Name, "");
        if (string.IsNullOrEmpty(name)) return Error(StatusCodes.Status400BadRequest, "invalid_name");

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, id, ct);   // who is in the group, and how many threads are open, hold still
        var members = await db.Members.Where(m => m.ConversationId == id).Select(m => new { m.UserId, m.JoinedKey }).ToListAsync(ct);
        if (members.All(m => m.UserId != me)) return Results.NotFound();
        if (request.RootMessageId is { } root
            && !await db.Messages.AnyAsync(m => m.Id == root && m.ConversationId == id && m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null, ct))
            return Error(StatusCodes.Status400BadRequest, "invalid_root");
        if (await OpenThreads(db, id, ct) >= options.Value.MaxOpenThreads) return Error(StatusCodes.Status409Conflict, "too_many_threads");

        var now = clock.GetUtcNow();
        var thread = new Conversation { Id = Guid.NewGuid(), Kind = ConversationKind.Thread, ParentId = id, RootMessageId = request.RootMessageId, Title = name, CreatedBy = me, CreatedAt = now };
        db.Conversations.Add(thread);
        foreach (var m in members)
            db.Members.Add(new ConversationMember { ConversationId = thread.Id, UserId = m.UserId, JoinedAt = now, JoinedKey = m.JoinedKey });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        live.ConversationsChanged(members.Select(m => m.UserId).ToList());
        return Results.Ok(new { id = thread.Id });
    }

    private static async Task<IResult> List(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.Kind != ConversationKind.Group) return Error(StatusCodes.Status400BadRequest, "not_a_group");
        var threads = await (
            from c in db.Conversations
            where c.ParentId == id
            join m in db.Members on c.Id equals m.ConversationId
            where m.UserId == me
            orderby (c.LastMessageAt ?? c.CreatedAt) descending
            select new
            {
                id = c.Id, name = c.Title, rootMessageId = c.RootMessageId, startedBy = c.CreatedBy, lastSeq = c.LastSeq, lastReadSeq = m.LastReadSeq,
                closed = c.ThreadClosedAt != null, lastMessageAt = c.LastMessageAt,
                replies = db.Messages.Count(x => x.ConversationId == c.Id && x.Seq > m.JoinedSeq && x.Notice == null && x.DeletedAt == null),
                unread = db.Messages.Where(x => x.ConversationId == c.Id && x.Seq > m.LastReadSeq && x.SenderId != me && x.DeletedAt == null && x.Notice == null
                    && !db.Hides.Any(h => h.UserId == me && h.MessageId == x.Id)).OrderBy(x => x.Seq).Take(UnreadMost).Count(),
                followed = db.Messages.Any(x => x.ConversationId == c.Id && x.Seq > m.JoinedSeq && (x.SenderId == me || x.MentionsAll || x.Mentions.Contains(me))),
                last = db.Messages.Where(x => x.ConversationId == c.Id && x.Seq > m.JoinedSeq && x.Notice == null && !db.Hides.Any(h => h.UserId == me && h.MessageId == x.Id))
                    .OrderByDescending(x => x.Seq).Select(x => (Guid?)x.Id).FirstOrDefault(),
            }).ToListAsync(ct);
        var lasts = await LastLines.Of(db, threads.Where(t => t.last is not null).Select(t => t.last!.Value).ToList(), ct);
        return Results.Ok(new
        {
            threads = threads.Select(t => new
            {
                t.id, t.name, t.rootMessageId, t.startedBy, t.lastSeq, t.lastReadSeq, t.closed, t.lastMessageAt, t.replies, t.unread, t.followed,
                lastMessage = t.last is { } last && lasts.TryGetValue(last, out var line) ? LastLines.Json(line) : null,
            }),
        });
    }

    /// <summary>Its starter, the group's leader or a deputy closes a thread (read-only) or opens it again. Setting what it is changes nothing.</summary>
    private static async Task<IResult> SetClosed(Guid id, ClosedRequest request, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live,
        IOptions<ChatOptions> options, CancellationToken ct)
    {
        if (request.On is not { } on) return Error(StatusCodes.Status400BadRequest, "invalid_setting");
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is not { Kind: ConversationKind.Thread, Parent: { } group }) return Results.NotFound();

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, id, ct);   // the group first, so a send is wholly before or after
        var role = await db.Members.Where(m => m.ConversationId == group && m.UserId == me).Select(m => (GroupRole?)m.Role).SingleOrDefaultAsync(ct);
        var thread = await db.Conversations.Where(c => c.Id == id).Select(c => new { c.CreatedBy, c.ThreadClosedAt }).SingleOrDefaultAsync(ct);
        if (role is null || thread is null) return Results.NotFound();
        if (thread.CreatedBy != me && role == GroupRole.Member) return Error(StatusCodes.Status403Forbidden, "not_allowed");
        if (on == (thread.ThreadClosedAt is not null)) return Results.NoContent();
        if (!on && await OpenThreads(db, group, ct) >= options.Value.MaxOpenThreads) return Error(StatusCodes.Status409Conflict, "too_many_threads");
        var at = on ? clock.GetUtcNow() : (DateTimeOffset?)null;
        await db.Conversations.Where(c => c.Id == id).ExecuteUpdateAsync(s => s.SetProperty(c => c.ThreadClosedAt, at), ct);
        var members = await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct);
        await tx.CommitAsync(ct);
        live.ConversationsChanged(members);
        return Results.NoContent();
    }
}
