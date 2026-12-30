using System.Text.RegularExpressions;
using static Gom.Web.ApiErrors;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Social;

/// <summary>A group's audio rooms (docs/requirements.md, THR): making one, going in and out, and what the devices inside pass each other.</summary>
public static partial class RoomEndpoints
{
    public sealed record NameRequest(string? Name);
    public sealed record SignalRequest(Guid? To, string? Type, string? Sdp);
    public sealed record OnRequest(bool? On);

    public static void MapRooms(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/conversations/{id:guid}/rooms").RequireAuthorization();
        group.MapGet("", List);
        group.MapPost("", Make);
        var room = app.MapGroup("/api/rooms/{id:guid}").RequireAuthorization();
        room.MapPatch("", Rename);
        room.MapDelete("", Delete);
        room.MapPost("/join", Join);
        room.MapPost("/leave", Leave);
        room.MapPost("/alive", Alive);
        room.MapPost("/relay", Relay);
        room.MapPost("/signal", Signal);
        room.MapPost("/muted", Muted);
        room.MapPost("/screen", Screen);
    }

    private static async Task<IResult> List(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.Kind != ConversationKind.Group) return Error(StatusCodes.Status400BadRequest, "not_a_group");
        var rooms = await db.Rooms.Where(r => r.GroupId == id).OrderBy(r => r.CreatedAt).ThenBy(r => r.Id).ToListAsync(ct);
        var inside = await (
            from p in db.RoomParties
            join r in db.Rooms on p.RoomId equals r.Id
            where r.GroupId == id
            join u in db.Users on p.UserId equals u.Id
            orderby p.JoinedAt, p.UserId
            select new { p.RoomId, p.UserId, u.DisplayName, u.AvatarId, p.Muted }).ToListAsync(ct);
        return Results.Ok(new
        {
            rooms = rooms.Select(r => new
            {
                id = r.Id, name = r.Name, createdBy = r.CreatedBy, sharing = r.SharingUserId,
                people = inside.Where(p => p.RoomId == r.Id).Select(p => new { id = p.UserId, displayName = p.DisplayName, avatar = p.AvatarId, muted = p.Muted }),
            }),
        });
    }

    private static async Task<IResult> Make(Guid id, NameRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.Kind != ConversationKind.Group) return Error(StatusCodes.Status400BadRequest, "not_a_group");
        var name = request.Name is null ? null : DisplayName.Normalize(request.Name, "");
        if (string.IsNullOrEmpty(name)) return Error(StatusCodes.Status400BadRequest, "invalid_name");
        var room = new AudioRoom { Id = Guid.CreateVersion7(), GroupId = id, Name = name, CreatedBy = me, CreatedAt = clock.GetUtcNow() };
        db.Rooms.Add(room);
        await db.SaveChangesAsync(ct);
        await Rooms.Changed(db, relay, id, ct);
        return Results.Ok(new { id = room.Id });
    }

    /// <summary>A room, for a member of its group (anyone else: not found).</summary>
    private static Task<AudioRoom?> Mine(GomDbContext db, Guid room, Guid me, CancellationToken ct) =>
        db.Rooms.AsNoTracking().SingleOrDefaultAsync(r => r.Id == room && db.Members.Any(m => m.ConversationId == r.GroupId && m.UserId == me), ct);

    /// <summary>Its maker, the leader or a deputy, while it is empty: the refusal, or null.</summary>
    private static async Task<IResult?> MayChange(GomDbContext db, AudioRoom room, Guid me, CancellationToken ct)
    {
        var role = await db.Members.Where(m => m.ConversationId == room.GroupId && m.UserId == me).Select(m => m.Role).SingleAsync(ct);
        if (room.CreatedBy != me && role == GroupRole.Member) return Error(StatusCodes.Status403Forbidden, "not_allowed");
        return await db.RoomParties.AnyAsync(p => p.RoomId == room.Id, ct) ? Error(StatusCodes.Status409Conflict, "room_not_empty") : null;
    }

    private static async Task<IResult> Rename(Guid id, NameRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Mine(db, id, me, ct) is not { } room) return Results.NotFound();
        var name = request.Name is null ? null : DisplayName.Normalize(request.Name, "");
        if (string.IsNullOrEmpty(name)) return Error(StatusCodes.Status400BadRequest, "invalid_name");
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, room.GroupId, ct);   // nobody joins while it is being changed
        if (await MayChange(db, room, me, ct) is { } refused) return refused;
        await db.Rooms.Where(r => r.Id == id).ExecuteUpdateAsync(s => s.SetProperty(r => r.Name, name), ct);
        await tx.CommitAsync(ct);
        await Rooms.Changed(db, relay, room.GroupId, ct);
        return Results.NoContent();
    }

    private static async Task<IResult> Delete(Guid id, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Mine(db, id, me, ct) is not { } room) return Results.NotFound();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, room.GroupId, ct);
        if (await MayChange(db, room, me, ct) is { } refused) return refused;
        await db.Rooms.Where(r => r.Id == id).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);
        await Rooms.Changed(db, relay, room.GroupId, ct);
        return Results.NoContent();
    }

    /// <summary>Whether either of two people has blocked the other: then they connect through the relay alone (THR-9).</summary>
    private static Task<bool> Blocked(GomDbContext db, Guid a, Guid b, CancellationToken ct) =>
        db.Blocks.AnyAsync(x => (x.BlockerId == a && x.BlockedId == b) || (x.BlockerId == b && x.BlockedId == a), ct);

    /// <summary>
    /// In, on this device: from another room or another device of one's own, the place moves here. The answer has who is there already,
    /// whom the newcomer offers to, and the relay to do it through.
    /// </summary>
    private static async Task<IResult> Join(Guid id, HttpContext http, GomDbContext db, TimeProvider clock, CallRelay relay, LiveDelivery live, TurnLogins turn,
        TurnLimiter limiter, Push.PushQueue push, IOptions<CallOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        var o = options.Value;
        if (await Mine(db, id, me, ct) is not { } room) return Results.NotFound();
        if (await db.CallParties.AnyAsync(p => p.UserId == me, ct)) return Error(StatusCodes.Status409Conflict, "in_call");
        if (limiter.TryTake(me) is { } wait)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
            return Error(StatusCodes.Status429TooManyRequests, "too_many_calls");
        }

        var now = clock.GetUtcNow();
        Rooms.Left? before;
        Message? line = null;
        var notify = false;
        var roomName = "";
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Conversations.Lock(db, room.GroupId, ct);   // how many are in, and who is a member, hold still
            if (!await db.Members.AnyAsync(m => m.ConversationId == room.GroupId && m.UserId == me, ct)
                || !await db.Rooms.AnyAsync(r => r.Id == id, ct)) return Results.NotFound();
            if (await db.RoomParties.CountAsync(p => p.RoomId == id && p.UserId != me, ct) >= o.RoomPeople)
                return Error(StatusCodes.Status409Conflict, "room_full");
            before = await Rooms.Take(db, me, ct);
            db.RoomParties.Add(new RoomParty { UserId = me, RoomId = id, SessionId = session, JoinedAt = now, SeenAt = now });
            await db.SaveChangesAsync(ct);
            // The first one in starts the talk: a line in the chat and, unless this room was told of a short while ago, a notification.
            var talk = await db.Rooms.Where(r => r.Id == id).Select(r => new { r.Name, r.TalkLineId, r.ToldAt }).SingleAsync(ct);
            if (talk.TalkLineId is null)
            {
                line = await Notices.Write(db, room.GroupId, me, NoticeKind.Talk, null, Notices.Talk(talk.Name), now, ct);
                notify = talk.ToldAt is null || talk.ToldAt <= now.AddSeconds(-o.RoomToldSeconds);
                roomName = talk.Name;
                var told = notify ? now : talk.ToldAt;
                await db.Rooms.Where(r => r.Id == id).ExecuteUpdateAsync(s => s.SetProperty(r => r.TalkLineId, line.Id).SetProperty(r => r.ToldAt, told), ct);
            }
            await tx.CommitAsync(ct);
        }
        // The device it moved from is told and stops; the same device joining again is not.
        if (before is not null && before.Session != session) await Rooms.Tell(db, relay, live, before, now, ct, "elsewhere");
        else if (before is not null) { relay.Forget(me); await Rooms.EndTalks(db, live, now, ct, before.Room); await Rooms.Changed(db, relay, before.Group, ct); }
        if (line is not null)
        {
            await Notices.Publish(db, live, line, ct);
            if (notify)
            {
                var starter = await db.Users.Where(u => u.Id == me).Select(u => u.DisplayName).SingleAsync(ct);
                push.Enqueue(new Push.PushJob(room.GroupId, line.Seq, me, starter, 0, 0, MessageId: line.Id, TalkRoom: roomName));
            }
        }

        var people = await (
            from p in db.RoomParties
            where p.RoomId == id && p.UserId != me
            join u in db.Users on p.UserId equals u.Id
            orderby p.JoinedAt, p.UserId
            select new
            {
                id = p.UserId, displayName = u.DisplayName, avatar = u.AvatarId, muted = p.Muted,
                relayOnly = db.Blocks.Any(x => (x.BlockerId == me && x.BlockedId == p.UserId) || (x.BlockerId == p.UserId && x.BlockedId == me)),
                // Only the one who blocked is told who it is (THR-9).
                youBlocked = db.Blocks.Any(x => x.BlockerId == me && x.BlockedId == p.UserId),
            }).ToListAsync(ct);
        var login = await turn.IssueAsync(me, ct);
        if (login.Username is { } name) relay.Issued(me, name);
        await Rooms.Changed(db, relay, room.GroupId, ct);
        var sharing = await db.Rooms.Where(r => r.Id == id).Select(r => r.SharingUserId).SingleAsync(ct);
        return Results.Ok(new { people, sharing, iceServers = login.IceServers, relay = login.Username is not null, seconds = login.Seconds, aliveSeconds = o.AliveSeconds });
    }

    /// <summary>The caller's place in this room, on this device; null when they are not in it from here.</summary>
    private static Task<RoomParty?> Party(GomDbContext db, Guid room, Guid me, Guid session, CancellationToken ct) =>
        db.RoomParties.AsNoTracking().SingleOrDefaultAsync(p => p.UserId == me && p.RoomId == room && p.SessionId == session, ct);

    private static IResult NotIn() => Error(StatusCodes.Status403Forbidden, "not_in_room");

    private static async Task<IResult> Leave(Guid id, HttpContext http, GomDbContext db, CallRelay relay, LiveDelivery live, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Party(db, id, me, GomClaims.Session(http.User), ct) is not null)
            await Rooms.Tell(db, relay, live, await Rooms.Take(db, me, ct), clock.GetUtcNow(), ct);
        return Results.NoContent();
    }

    private static async Task<IResult> Alive(Guid id, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        var now = clock.GetUtcNow();
        var there = await db.RoomParties.Where(p => p.UserId == me && p.RoomId == id && p.SessionId == session)
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.SeenAt, now), ct);
        return there == 0 ? NotIn() : Results.NoContent();
    }

    /// <summary>A fresh relay login for a device that has been in a long while.</summary>
    private static async Task<IResult> Relay(Guid id, HttpContext http, GomDbContext db, CallRelay relay, TurnLogins turn, TurnLimiter limiter, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Party(db, id, me, GomClaims.Session(http.User), ct) is null) return NotIn();
        if (limiter.TryTake(me) is { } wait)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
            return Error(StatusCodes.Status429TooManyRequests, "too_many_calls");
        }
        var login = await turn.IssueAsync(me, ct);
        if (login.Username is { } name) relay.Issued(me, name);
        return Results.Ok(new { iceServers = login.IceServers, relay = login.Username is not null, seconds = login.Seconds });
    }

    /// <summary>An offer or answer, passed to someone else in the room, to the device they are in it with.</summary>
    private static async Task<IResult> Signal(Guid id, SignalRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Party(db, id, me, GomClaims.Session(http.User), ct) is null) return NotIn();
        if (request.To is not { } to || request.Type is not ("offer" or "answer")) return Error(StatusCodes.Status400BadRequest, "missing_fields");
        if (CallEndpoints.CleanSdp(request.Sdp) is not var (sdp, _, _)) return Error(StatusCodes.Status400BadRequest, "invalid_sdp");
        var theirs = await db.RoomParties.AsNoTracking().SingleOrDefaultAsync(p => p.UserId == to && p.RoomId == id && to != me, ct);
        if (theirs is null) return Error(StatusCodes.Status409Conflict, "not_in_room");
        var blocked = await Blocked(db, me, to, ct);
        // Blocked: only the addresses of the relay go across, so neither learns the other's, whatever the page does (THR-9).
        if (blocked) sdp = RelayOnly(sdp);
        relay.Send(to, Frames.RoomSignal(id, me, request.Type, sdp, blocked), onlySession: theirs.SessionId);
        return Results.NoContent();
    }

    /// <summary>
    /// Only the relay's addresses: other candidates are dropped, and what else can name the sender's own (a relayed candidate's
    /// "raddr", the connection and RTCP lines) is blanked.
    /// </summary>
    private static string RelayOnly(string sdp) => string.Join('\n', sdp.Split('\n')
        .Where(line => !line.StartsWith("a=rtcp:", StringComparison.Ordinal)
            && (!line.StartsWith("a=candidate:", StringComparison.Ordinal) || line.Contains(" typ relay", StringComparison.Ordinal)))
        .Select(line => line.StartsWith("c=IN ", StringComparison.Ordinal) ? "c=IN IP4 0.0.0.0" + (line.EndsWith('\r') ? "\r" : "")
            : line.StartsWith("a=candidate:", StringComparison.Ordinal) ? Related().Replace(line, " raddr 0.0.0.0 rport 0") : line));

    [GeneratedRegex(@" raddr \S+ rport \d+")]
    private static partial Regex Related();

    private static async Task<IResult> Muted(Guid id, OnRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (request.On is not { } on) return Error(StatusCodes.Status400BadRequest, "missing_fields");
        if (await Mine(db, id, me, ct) is not { } room) return Results.NotFound();
        var changed = await db.RoomParties.Where(p => p.UserId == me && p.RoomId == id && p.SessionId == session)
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.Muted, on), ct);
        if (changed == 0) return NotIn();
        await Rooms.Changed(db, relay, room.GroupId, ct);
        return Results.NoContent();
    }

    /// <summary>"I am sharing my screen" (or no longer). One person at a time (THR-10).</summary>
    private static async Task<IResult> Screen(Guid id, OnRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (request.On is not { } on) return Error(StatusCodes.Status400BadRequest, "missing_fields");
        if (await Mine(db, id, me, ct) is not { } room) return Results.NotFound();
        if (await Party(db, id, me, GomClaims.Session(http.User), ct) is null) return NotIn();
        if (on)
        {
            var mine = await db.Rooms.Where(r => r.Id == id && (r.SharingUserId == null || r.SharingUserId == me))
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.SharingUserId, me), ct);
            if (mine == 0) return Error(StatusCodes.Status409Conflict, "screen_taken");
        }
        else await db.Rooms.Where(r => r.Id == id && r.SharingUserId == me).ExecuteUpdateAsync(s => s.SetProperty(r => r.SharingUserId, (Guid?)null), ct);
        await Rooms.Changed(db, relay, room.GroupId, ct);
        return Results.NoContent();
    }
}
