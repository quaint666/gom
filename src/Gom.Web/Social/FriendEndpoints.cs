using static Gom.Web.ApiErrors;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Gom.Web.Social;

/// <summary>How fast one person may make friend requests, by Gom ID and from a group alike.</summary>
public sealed record FriendLimiter(Chat.SendLimiter Requests);

/// <summary>Friend requests, the friend list, and blocking. People are named by their exact Gom ID, never searched.</summary>
public static class FriendEndpoints
{
    public sealed record AskRequest(string? GomId);

    public static void MapFriends(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").RequireAuthorization();
        api.MapGet("/friends", List);
        api.MapPost("/friends/requests", Ask);
        api.MapPost("/friends/requests/{gomId}/accept", Accept);
        api.MapDelete("/friends/requests/{gomId}", Withdraw);
        api.MapDelete("/friends/{gomId}", Unfriend);
        api.MapGet("/blocks", ListBlocks);
        api.MapPost("/blocks/{gomId}", Block);
        api.MapDelete("/blocks/{gomId}", Unblock);
        api.MapPost("/blocks/by-id/{userId:guid}", BlockById);
        api.MapDelete("/blocks/by-id/{userId:guid}", UnblockById);
    }

    /// <summary>
    /// The member with this exact Gom ID (any case, spaces trimmed), or null. A locked member counts as absent, and so does anything that
    /// cannot be a Gom ID (it never reaches the database: PostgreSQL refuses a NUL in text, which would be a 500).
    /// </summary>
    internal static Task<Guid?> FindMember(GomDbContext db, string? gomId, CancellationToken ct)
    {
        var id = (gomId ?? "").Trim().ToLowerInvariant();
        if (!GomId.IsValid(id)) return Task.FromResult<Guid?>(null);
        // A request to join is nobody yet: it cannot be found, befriended or messaged.
        return db.Users.Usable().Where(u => u.GomId == id).Select(u => (Guid?)u.Id).SingleOrDefaultAsync(ct);
    }

    private static async Task<IResult> List(HttpContext http, GomDbContext db, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var rows = await (
            from f in db.Friendships
            where f.UserLow == me || f.UserHigh == me
            join u in db.Users.Unlocked() on (f.UserLow == me ? f.UserHigh : f.UserLow) equals u.Id
            // A request from someone I blocked is not shown to me (they see it as waiting; see AskAsync).
            where !(f.Status == FriendStatus.Pending && f.RequestedBy != me && db.Blocks.Any(b => b.BlockerId == me && b.BlockedId == u.Id))
            orderby u.DisplayName, u.GomId
            select new { f.Status, f.RequestedBy, f.CreatedAt, u.GomId, u.DisplayName, u.AvatarId, OtherId = u.Id }).ToListAsync(ct);

        return Results.Ok(new
        {
            friends = rows.Where(r => r.Status == FriendStatus.Accepted).Select(r => new { id = r.OtherId, gomId = r.GomId, displayName = r.DisplayName, avatar = r.AvatarId }),
            incoming = rows.Where(r => r.Status == FriendStatus.Pending && r.RequestedBy != me)
                .Select(r => new { id = r.OtherId, gomId = r.GomId, displayName = r.DisplayName, avatar = r.AvatarId, createdAt = r.CreatedAt, quiet = notices.Quiet(r.OtherId, me) }),
            outgoing = rows.Where(r => r.Status == FriendStatus.Pending && r.RequestedBy == me)
                // No picture: whoever was asked has not chosen to be known yet, and the picture would not be served (PeopleEndpoints.MayKnow).
                .Select(r => new { gomId = r.GomId, displayName = r.DisplayName, createdAt = r.CreatedAt }),
        });
    }

    private static async Task<IResult> Ask(AskRequest request, HttpContext http, GomDbContext db, TimeProvider clock, FriendNotices notices, FriendLimiter limiter, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FindMember(db, request.GomId, ct);
        if (other is null) return Error(StatusCodes.Status404NotFound, "user_not_found");
        return await AskAsync(db, clock, notices, limiter, me, http.User.FindFirst(GomClaims.DisplayName)!.Value, other.Value, ct);
    }

    /// <summary>
    /// Asks one person to be friends. Shared by "ask by Gom ID" and "ask a member of a group you are both in". The person asked is told
    /// (open pages at once, every device by push), unless they blocked you: they must not see a request, and you must not learn why.
    /// </summary>
    internal static async Task<IResult> AskAsync(GomDbContext db, TimeProvider clock, FriendNotices notices, FriendLimiter limiter, Guid me, string myName, Guid other, CancellationToken ct)
    {
        if (other == me) return Error(StatusCodes.Status400BadRequest, "cannot_add_self");

        if (await db.Blocks.AnyAsync(b => b.BlockerId == me && b.BlockedId == other, ct)) return Error(StatusCodes.Status409Conflict, "you_blocked_them");
        // Someone who blocked you must not learn it: the request is stored as any other and shows in your list as waiting, but the one who
        // blocked you is never shown it while the block stands (an answer "pending" with nothing in your list gave the block away).

        var (low, high) = Friendship.Order(me, other);
        // Two people asking each other at once: one insert loses the race, then sees the other's request and accepts it.
        var counted = false;
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var existing = await db.Friendships.AsNoTracking().SingleOrDefaultAsync(f => f.UserLow == low && f.UserHigh == high, ct);
            if (existing is not null)
            {
                if (existing.Status == FriendStatus.Accepted) return Error(StatusCodes.Status409Conflict, "already_friends");
                if (existing.RequestedBy == me) return Results.Ok(new { status = "pending" });
                var now = clock.GetUtcNow();
                var became = await db.Friendships.Where(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Pending)
                    .ExecuteUpdateAsync(s => s.SetProperty(f => f.Status, FriendStatus.Accepted).SetProperty(f => f.AcceptedAt, (DateTimeOffset?)now), ct);
                // They asked first, so this answers their request: they are told as if they had been accepted.
                if (became > 0)
                {
                    notices.Answered(other, me);
                    await ConversationEndpoints.DirectBetween(db, clock, me, low, high, ct);   // new friends are in each other's list at once
                    if (!await BlockedBy(db, other, me, ct)) notices.Accepted(me, myName, other);
                }
                return Results.Ok(new { status = "friends" });
            }

            // Only a new request counts: answering theirs, or asking again while one waits, tells nobody anything new.
            if (!counted && limiter.Requests.TryTake(me) is not null) return Error(StatusCodes.Status429TooManyRequests, "too_many_friend_requests");
            counted = true;
            db.Friendships.Add(new Friendship { UserLow = low, UserHigh = high, RequestedBy = me, Status = FriendStatus.Pending, CreatedAt = clock.GetUtcNow() });
            try
            {
                await db.SaveChangesAsync(ct);
                if (!await BlockedBy(db, other, me, ct)) notices.Asked(me, myName, other);
                return Results.Ok(new { status = "pending" });
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                db.ChangeTracker.Clear();
            }
        }
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
    }

    /// <summary>Whether <paramref name="blocker"/> blocked <paramref name="blocked"/>.</summary>
    private static Task<bool> BlockedBy(GomDbContext db, Guid blocker, Guid blocked, CancellationToken ct) =>
        db.Blocks.AnyAsync(b => b.BlockerId == blocker && b.BlockedId == blocked, ct);

    private static async Task<IResult> Accept(string gomId, HttpContext http, GomDbContext db, TimeProvider clock, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FindMember(db, gomId, ct);
        if (other is null) return Results.NotFound();
        var (low, high) = Friendship.Order(me, other.Value);
        var now = clock.GetUtcNow();
        // Only the one who was asked can accept: the request must have come from the other person. Not while either has blocked the other.
        var accepted = await db.Friendships
            .Where(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Pending && f.RequestedBy == other
                && !db.Blocks.Any(b => (b.BlockerId == me && b.BlockedId == other) || (b.BlockerId == other && b.BlockedId == me)))
            .ExecuteUpdateAsync(s => s.SetProperty(f => f.Status, FriendStatus.Accepted).SetProperty(f => f.AcceptedAt, (DateTimeOffset?)now), ct);
        if (accepted == 0) return Results.NotFound();
        notices.Answered(other.Value, me);
        await ConversationEndpoints.DirectBetween(db, clock, me, low, high, ct);   // new friends are in each other's list at once
        notices.Accepted(me, http.User.FindFirst(GomClaims.DisplayName)!.Value, other.Value);
        return Results.NoContent();
    }

    /// <summary>The one asked declines, or the one who asked cancels: the request disappears either way.</summary>
    private static async Task<IResult> Withdraw(string gomId, HttpContext http, GomDbContext db, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FindMember(db, gomId, ct);
        if (other is null) return Results.NotFound();
        var (low, high) = Friendship.Order(me, other.Value);
        var declined = await db.Friendships.AnyAsync(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Pending && f.RequestedBy == other, ct);
        var removed = await db.Friendships.Where(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Pending).ExecuteDeleteAsync(ct);
        if (removed == 0) return Results.NotFound();
        if (declined) notices.Answered(other.Value, me);
        notices.Changed(other.Value);   // a declined request goes quietly: only their lists change, with no push
        notices.Changed(me);   // your other devices
        return Results.NoContent();
    }

    private static async Task<IResult> Unfriend(string gomId, HttpContext http, GomDbContext db, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FindMember(db, gomId, ct);
        if (other is null) return Results.NotFound();
        var (low, high) = Friendship.Order(me, other.Value);
        var removed = await db.Friendships.Where(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Accepted).ExecuteDeleteAsync(ct);
        if (removed == 0) return Results.NotFound();
        notices.Changed(other.Value);
        notices.Changed(me);
        return Results.NoContent();
    }

    private static async Task<IResult> ListBlocks(HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        // Names only: someone blocked from a group was never a friend, and a Gom ID is a friend's to see (FRD-15).
        return Results.Ok(await (from b in db.Blocks where b.BlockerId == me
                                 join u in db.Users on b.BlockedId equals u.Id
                                 orderby u.DisplayName, u.Id
                                 select new { id = u.Id, displayName = u.DisplayName }).ToListAsync(ct));
    }

    private static async Task<IResult> Block(string gomId, HttpContext http, GomDbContext db, TimeProvider clock, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FindToBlock(db, gomId, ct);
        if (other is null) return Results.NotFound();
        return await BlockAsync(db, clock, notices, me, other.Value, ct);
    }

    /// <summary>Someone in a conversation with you, a friend or not, blocked by the id you see them by (FRD-14).</summary>
    private static async Task<IResult> BlockById(Guid userId, HttpContext http, GomDbContext db, TimeProvider clock, FriendNotices notices, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (userId != me && !(await PeopleEndpoints.Shared(db, me, userId).AnyAsync(ct) && await db.Users.AnyAsync(u => u.Id == userId && u.DeletedAt == null, ct)))
            return Results.NotFound();
        return await BlockAsync(db, clock, notices, me, userId, ct);
    }

    private static async Task<IResult> BlockAsync(GomDbContext db, TimeProvider clock, FriendNotices notices, Guid me, Guid other, CancellationToken ct)
    {
        if (other == me) return Error(StatusCodes.Status400BadRequest, "cannot_add_self");

        var now = clock.GetUtcNow();
        var (low, high) = Friendship.Order(me, other);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlAsync($"INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES ({me}, {other}, {now}) ON CONFLICT DO NOTHING", ct);
        await db.Friendships.Where(f => f.UserLow == low && f.UserHigh == high).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);
        notices.Changed(me);   // your other devices only: the one blocked is told nothing
        return Results.NoContent();
    }

    /// <summary>As <see cref="FindMember"/>, and a locked member too: whom you block does not depend on whether they can sign in.</summary>
    private static Task<Guid?> FindToBlock(GomDbContext db, string gomId, CancellationToken ct)
    {
        var id = gomId.Trim().ToLowerInvariant();
        if (!GomId.IsValid(id)) return Task.FromResult<Guid?>(null);
        return db.Users.Where(u => u.GomId == id && u.RequestedAt == null && u.DeletedAt == null).Select(u => (Guid?)u.Id).SingleOrDefaultAsync(ct);
    }

    private static async Task<IResult> Unblock(string gomId, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FindToBlock(db, gomId, ct);
        if (other is null) return Results.NotFound();
        await db.Blocks.Where(b => b.BlockerId == me && b.BlockedId == other).ExecuteDeleteAsync(ct);
        return Results.NoContent();
    }

    /// <summary>Only ever your own block, so it says nothing about anyone: whoever was not blocked stays so.</summary>
    private static async Task<IResult> UnblockById(Guid userId, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        await db.Blocks.Where(b => b.BlockerId == me && b.BlockedId == userId).ExecuteDeleteAsync(ct);
        return Results.NoContent();
    }
}
