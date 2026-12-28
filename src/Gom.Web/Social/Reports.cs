using System.Globalization;
using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Uploads;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Social;

/// <summary>Reports to the owner (configuration section "Reports").</summary>
public sealed class ReportOptions
{
    /// <summary>A report nobody closed, and the record of what was done, are deleted after this many days.</summary>
    public int KeepDays { get; set; } = 180;

    /// <summary>At most this many reports from one person in any 24 hours.</summary>
    public int PerDay { get; set; } = 10;
}

/// <summary>One message as the reporter saw it when they reported. Files are not copied, only that there were some.</summary>
/// <summary><paramref name="Encrypted"/>: an encrypted message the reporter did not report, whose words the server cannot read.</summary>
public sealed record ReportLine(Guid SenderId, string Sender, DateTimeOffset At, string Body, bool Sticker, int Pictures, int Videos, int Files, bool Reported, bool Encrypted = false);

/// <summary>
/// "Report": a message, a person or a group, to the owner and nobody else (docs/requirements.md, RPT). The server copies what the
/// reporter can see, so it is still there if the words are taken back; the one reported is told nothing.
/// </summary>
public static class Reports
{
    /// <summary>The longest note a reporter may add.</summary>
    public const int NoteMaxChars = 500;
    /// <summary>How many messages before the reported one go with it.</summary>
    public const int Before = 5;

    /// <param name="MessageKey">For an encrypted message, the key that opens it and no other, base64.</param>
    public sealed record ReportRequest(Guid? ConversationId = null, Guid? MessageId = null, Guid? UserId = null, string? Note = null, bool Block = false, string? MessageKey = null);

    public static void MapReports(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/reports", Send).RequireAuthorization();
        var owner = app.MapGroup("/api/owner").RequireAuthorization("Owner");
        owner.MapGet("/reports", List);
        owner.MapDelete("/reports/{id:guid}", Close);
        owner.MapDelete("/reports/{id:guid}/message", RemoveMessage);
    }

    private static async Task<IResult> Send(ReportRequest request, HttpContext http, GomDbContext db, TimeProvider clock, IOptions<ReportOptions> options, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        string? note = null;
        if (!string.IsNullOrWhiteSpace(request.Note) && (note = ContactEndpoints.Clean(request.Note, NoteMaxChars, lines: true)) is null)
            return Error(StatusCodes.Status400BadRequest, "invalid_report");

        var now = clock.GetUtcNow();
        var report = new Report { Id = Guid.NewGuid(), ReporterId = me, CreatedAt = now, Note = note };
        List<ReportLine> lines = [];
        if (request is { ConversationId: { } chat, MessageId: { } message, UserId: null })
        {
            var access = await Access.Of(db, chat, me, ct);
            if (access is null || access.Kind == ConversationKind.Announce) return Results.NotFound();
            var seen = db.Messages.AsNoTracking().Where(m => m.ConversationId == chat && m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null
                && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id));
            var found = await seen.Where(m => m.Id == message).SingleOrDefaultAsync(ct);
            if (found is null) return Results.NotFound();
            if (found.SenderId == me) return Error(StatusCodes.Status400BadRequest, "invalid_report");
            // An encrypted message is reported with its own key: without one that opens it, the owner would be sent nothing to judge.
            Keys.Opened? opened = null;
            if (found.Ciphertext is not null && (opened = Keys.ReportedMessage.Open(found, Keys.KeyEndpoints.Bytes(request.MessageKey, 32))) is null)
                return Error(StatusCodes.Status400BadRequest, "invalid_report");
            var copied = await (from m in seen.Where(m => m.Seq <= found.Seq).OrderByDescending(m => m.Seq).Take(Before + 1)
                                join u in db.Users on m.SenderId equals u.Id
                                orderby m.Seq
                                select new { m.Id, m.SenderId, u.DisplayName, m.CreatedAt, m.Body, Sticker = m.Sticker != null, Sealed = m.Ciphertext != null }).ToListAsync(ct);
            var ids = copied.Select(c => c.Id).ToList();
            var files = await db.Attachments.AsNoTracking().Where(a => a.MessageId != null && ids.Contains(a.MessageId.Value))
                .Select(a => new { Message = a.MessageId!.Value, a.Kind }).ToListAsync(ct);
            int Count(Guid id, AttachmentKind kind) => files.Count(f => f.Message == id && f.Kind == kind);
            lines = copied.Select(c =>
            {
                var words = c.Id == message ? opened : null;
                return new ReportLine(c.SenderId, c.DisplayName, c.CreatedAt, words?.Text ?? c.Body, words?.Sticker ?? c.Sticker,
                    Count(c.Id, AttachmentKind.Image), Count(c.Id, AttachmentKind.Video), Count(c.Id, AttachmentKind.File), c.Id == message, c.Sealed && words is null);
            }).ToList();
            (report.Kind, report.AboutUserId, report.ConversationId, report.MessageId) = (ReportKind.Message, found.SenderId, chat, message);
        }
        else if (request is { UserId: { } person, MessageId: null, ConversationId: null })
        {
            // Only someone you could already open the card of: an id alone finds nobody.
            if (person == me || !await PeopleEndpoints.MayKnow(db, me, person, ct)) return Results.NotFound();
            (report.Kind, report.AboutUserId) = (ReportKind.Person, person);
        }
        else if (request is { ConversationId: { } group, MessageId: null, UserId: null })
        {
            var access = await Access.Of(db, group, me, ct);
            if (access is not { Kind: ConversationKind.Group }) return Results.NotFound();
            (report.Kind, report.ConversationId) = (ReportKind.Group, group);
        }
        else return Error(StatusCodes.Status400BadRequest, "invalid_report");

        if (report.ConversationId is { } where)
        {
            var home = await Threads.HomeOf(db, where, ct);   // a message of a thread is reported under its group's name
            report.GroupName = await db.Conversations.Where(c => c.Id == home && c.Kind == ConversationKind.Group).Select(c => c.Title).SingleOrDefaultAsync(ct);
        }
        report.Copy = JsonSerializer.Serialize(lines);

        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            // The reporter's row first: two taps at once cannot both count the same day, or both find no report yet.
            await Locks.Person(db, me, ct);
            var already = await db.Reports.AnyAsync(r => r.ReporterId == me && r.Kind == report.Kind && r.MessageId == report.MessageId
                && (report.Kind == ReportKind.Message || (r.AboutUserId == report.AboutUserId && r.ConversationId == report.ConversationId)), ct);
            if (!already)
            {
                var since = now.AddDays(-1);
                if (await db.ModerationActions.CountAsync(a => a.ActorId == me && a.Kind == ModerationKind.Reported && a.At > since, ct) >= options.Value.PerDay)
                    return Error(StatusCodes.Status429TooManyRequests, "report_limit");
                db.Reports.Add(report);
                // Counted apart from the report, which goes when it is closed; this says only that they reported, not whom.
                db.ModerationActions.Add(new ModerationAction { Id = Guid.NewGuid(), At = now, ActorId = me, Kind = ModerationKind.Reported });
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
            }
        }
        if (request.Block && report.AboutUserId is { } blocked) await BlockFriend(db, me, blocked, now, notices, ct);
        return Results.NoContent();
    }

    /// <summary>
    /// "Also block", for a friend only: the list of the blocked shows Gom IDs, which are a friend's to know and nobody else's.
    /// </summary>
    private static async Task BlockFriend(GomDbContext db, Guid me, Guid other, DateTimeOffset now, FriendNotices notices, CancellationToken ct)
    {
        var (low, high) = Friendship.Order(me, other);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (await db.Friendships.Where(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Accepted).ExecuteDeleteAsync(ct) == 0) return;
        await db.Database.ExecuteSqlAsync($"INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES ({me}, {other}, {now}) ON CONFLICT DO NOTHING", ct);
        await tx.CommitAsync(ct);
        notices.Changed(me);   // your other devices only: the one blocked is told nothing
    }

    private static async Task<IResult> List(GomDbContext db, TimeProvider clock, IOptions<ReportOptions> options, CancellationToken ct)
    {
        var cutoff = clock.GetUtcNow().AddDays(-options.Value.KeepDays);
        var rows = await db.Reports.AsNoTracking().Where(r => r.CreatedAt >= cutoff).OrderByDescending(r => r.CreatedAt).ToListAsync(ct);
        var ids = rows.Select(r => r.ReporterId).Concat(rows.Where(r => r.AboutUserId != null).Select(r => r.AboutUserId!.Value)).Distinct().ToList();
        var people = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id))
            .Select(u => new { u.Id, u.GomId, u.DisplayName, u.IsOwner, Locked = u.DisabledAt != null }).ToDictionaryAsync(u => u.Id, ct);
        var messages = rows.Where(r => r.MessageId != null).Select(r => r.MessageId!.Value).ToList();
        var there = (await db.Messages.Where(m => messages.Contains(m.Id) && m.DeletedAt == null).Select(m => m.Id).ToListAsync(ct)).ToHashSet();
        return Results.Ok(new
        {
            reports = rows.Select(r => new
            {
                id = r.Id, createdAt = r.CreatedAt, kind = r.Kind.ToString().ToLowerInvariant(), note = r.Note, group = r.GroupName,
                reporter = new { gomId = people[r.ReporterId].GomId, displayName = people[r.ReporterId].DisplayName },
                about = r.AboutUserId is { } a ? new { gomId = people[a].GomId, displayName = people[a].DisplayName, isOwner = people[a].IsOwner, locked = people[a].Locked } : null,
                canRemove = r.MessageId is { } m && there.Contains(m),
                lines = JsonSerializer.Deserialize<List<ReportLine>>(r.Copy)!.Select(l => new { sender = l.Sender, at = l.At, body = l.Body, sticker = l.Sticker, pictures = l.Pictures, videos = l.Videos, files = l.Files, reported = l.Reported, encrypted = l.Encrypted }),
            }),
        });
    }

    /// <summary>Closing a report deletes it, with its copy.</summary>
    private static async Task<IResult> Close(Guid id, GomDbContext db, CancellationToken ct)
    {
        await db.Reports.Where(r => r.Id == id).ExecuteDeleteAsync(ct);
        return Results.NoContent();
    }

    /// <summary>Removes the reported message, wherever it is: the owner need not be in that chat, and reads no more of it than the report.</summary>
    private static async Task<IResult> RemoveMessage(Guid id, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live, IBlobStore blobs, Push.PushQueue push, CancellationToken ct)
    {
        var message = await db.Reports.Where(r => r.Id == id).Select(r => r.MessageId).SingleOrDefaultAsync(ct);
        var found = message is null ? null : await db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.Id == message, ct);
        if (found is null) return Results.NotFound();
        var name = await db.Users.Where(u => u.Id == found.SenderId).Select(u => u.DisplayName).SingleAsync(ct);
        await MessageActions.TakeBack(db, found, clock.GetUtcNow(), GomClaims.User(http.User), name, live, blobs, push, ct);
        return Results.NoContent();
    }
}

/// <summary>Deletes reports and records of actions older than <see cref="ReportOptions.KeepDays"/>.</summary>
public static class ReportCleaner
{
    public static async Task<int> RunOnce(GomDbContext db, DateTimeOffset now, int keepDays, CancellationToken ct)
    {
        var cutoff = now.AddDays(-keepDays);
        await db.ModerationActions.Where(a => a.At < cutoff).ExecuteDeleteAsync(ct);
        return await db.Reports.Where(r => r.CreatedAt < cutoff).ExecuteDeleteAsync(ct);
    }
}

/// <summary>Runs <see cref="ReportCleaner"/> at start and every hour.</summary>
public sealed class ReportJanitor(IServiceScopeFactory scopes, IOptions<ReportOptions> options, TimeProvider clock, ILogger<ReportJanitor> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        try
        {
            do
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var removed = await ReportCleaner.RunOnce(scope.ServiceProvider.GetRequiredService<GomDbContext>(), clock.GetUtcNow(), options.Value.KeepDays, stop);
                    if (removed > 0) log.LogInformation("Deleted {Count} reports past their time", removed);
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Deleting old reports failed; it will be tried again"); }
            } while (await timer.WaitForNextTickAsync(stop));
        }
        catch (OperationCanceledException) { }
    }
}
