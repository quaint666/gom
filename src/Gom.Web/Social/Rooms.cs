using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Social;

/// <summary>
/// Who is in a group's audio rooms (docs/threads-and-rooms.md). The server holds it, a row a person, as it holds who is in a call; the
/// devices connect to each other, and the server only passes their offers and answers on. Taking a person out is two steps: the row,
/// inside whatever transaction is changing things (<see cref="Take"/>), and telling everyone once that is committed (<see cref="Tell"/>).
/// </summary>
public static class Rooms
{
    public sealed record Left(Guid Person, Guid Session, Guid Room, Guid Group);

    /// <summary>Takes <paramref name="person"/> out of the room they are in, if it is one of <paramref name="group"/>'s (null: any).</summary>
    internal static async Task<Left?> Take(GomDbContext db, Guid person, CancellationToken ct, Guid? group = null)
    {
        var at = await (from p in db.RoomParties
                        where p.UserId == person
                        join r in db.Rooms on p.RoomId equals r.Id
                        where @group == null || r.GroupId == @group
                        select new Left(p.UserId, p.SessionId, r.Id, r.GroupId)).SingleOrDefaultAsync(ct);
        if (at is null) return null;
        await db.RoomParties.Where(p => p.UserId == person && p.RoomId == at.Room).ExecuteDeleteAsync(ct);
        await db.Rooms.Where(r => r.Id == at.Room && r.SharingUserId == person).ExecuteUpdateAsync(s => s.SetProperty(r => r.SharingUserId, (Guid?)null), ct);
        return at;
    }

    /// <summary>After the commit: their relay logins are taken back, their device is told (with <paramref name="why"/>), and so is the group.</summary>
    internal static async Task Tell(GomDbContext db, CallRelay relay, LiveDelivery live, Left? left, DateTimeOffset now, CancellationToken ct, string why = "out")
    {
        if (left is null) return;
        relay.Forget(left.Person);
        relay.Send(left.Person, Frames.RoomOver(left.Room, why), onlySession: left.Session);
        await EndTalks(db, live, now, ct, left.Room);
        await Changed(db, relay, left.Group, ct);
    }

    /// <summary>
    /// Every talk whose room has emptied (<paramref name="only"/>: that room's, if it has): its line now says how long it was. Safe to
    /// call at any time and from several places at once.
    /// </summary>
    internal static async Task EndTalks(GomDbContext db, LiveDelivery live, DateTimeOffset now, CancellationToken ct, Guid? only = null)
    {
        var over = await db.Rooms.AsNoTracking().Where(r => (only == null || r.Id == only) && r.TalkLineId != null && !db.RoomParties.Any(p => p.RoomId == r.Id))
            .Select(r => new { r.Id, r.GroupId }).ToListAsync(ct);
        foreach (var room in over) await EndTalk(db, live, room.Id, room.GroupId, now, ct);
    }

    private static async Task EndTalk(GomDbContext db, LiveDelivery live, Guid room, Guid group, DateTimeOffset now, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, group, ct);   // nobody joins while the line is finished
        var at = await db.Rooms.AsNoTracking().Where(r => r.Id == room && !db.RoomParties.Any(p => p.RoomId == room))
            .Select(r => new { r.Name, r.TalkLineId }).SingleOrDefaultAsync(ct);
        if (at?.TalkLineId is not { } id) return;
        await db.Rooms.Where(r => r.Id == room).ExecuteUpdateAsync(s => s.SetProperty(r => r.TalkLineId, (Guid?)null), ct);
        var line = await db.Messages.SingleOrDefaultAsync(m => m.Id == id, ct);   // the owner may have trimmed it away
        long seq = 0;
        if (line is not null)
        {
            seq = (await db.Database.SqlQuery<long>($"UPDATE conversations SET last_seq = last_seq + 1 WHERE id = {group} RETURNING last_seq AS \"Value\"").ToListAsync(ct)).Single();
            line.Body = Notices.Talk(at.Name, (int)Math.Max(0, (now - line.CreatedAt).TotalSeconds));
            db.Events.Add(new MessageEvent { ConversationId = group, Seq = seq, Kind = EventKind.Updated, MessageId = id, CreatedAt = now });
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        if (line is not null) await Notices.Publish(db, live, line, seq, "updated", ct);
    }

    /// <summary>Tells the group's members to ask for its rooms again.</summary>
    internal static async Task Changed(GomDbContext db, CallRelay relay, Guid group, CancellationToken ct)
    {
        var frame = Frames.Rooms(group);
        foreach (var person in await db.Members.Where(m => m.ConversationId == group).Select(m => m.UserId).ToListAsync(ct)) relay.Send(person, frame);
    }

    /// <summary>The group is closed: its rooms go with it.</summary>
    internal static async Task Close(GomDbContext db, Guid group, CancellationToken ct)
    {
        await db.RoomParties.Where(p => db.Rooms.Any(r => r.Id == p.RoomId && r.GroupId == group)).ExecuteDeleteAsync(ct);
        await db.Rooms.Where(r => r.GroupId == group).ExecuteDeleteAsync(ct);
    }

    /// <summary>
    /// Takes out whoever may not stay: gone silent, alone too long, signed out, locked or deleted, or no longer in the group.
    /// </summary>
    internal static async Task<int> Sweep(GomDbContext db, CallRelay relay, LiveDelivery live, DateTimeOffset now, CallOptions o, CancellationToken ct)
    {
        await db.RoomParties.Where(p => p.AloneSince == null && !db.RoomParties.Any(x => x.RoomId == p.RoomId && x.UserId != p.UserId))
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.AloneSince, (DateTimeOffset?)now), ct);
        await db.RoomParties.Where(p => p.AloneSince != null && db.RoomParties.Any(x => x.RoomId == p.RoomId && x.UserId != p.UserId))
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.AloneSince, (DateTimeOffset?)null), ct);

        var silent = now.AddSeconds(-o.SilentSeconds);
        var alone = now.AddSeconds(-o.RoomAloneSeconds);
        var gone = await (
            from p in db.RoomParties
            join r in db.Rooms on p.RoomId equals r.Id
            where p.SeenAt <= silent || p.AloneSince <= alone
                || !db.Sessions.Any(s => s.Id == p.SessionId && s.RevokedAt == null && s.ExpiresAt > now)
                || !db.Users.Unlocked().Any(u => u.Id == p.UserId)
                || !db.Members.Any(m => m.ConversationId == r.GroupId && m.UserId == p.UserId)
            select p.UserId).ToListAsync(ct);
        foreach (var person in gone) await Tell(db, relay, live, await Take(db, person, ct), now, ct);
        await EndTalks(db, live, now, ct);   // whatever emptied a room without saying so
        return gone.Count;
    }
}
