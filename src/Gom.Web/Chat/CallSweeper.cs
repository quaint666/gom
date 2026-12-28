using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>
/// Every few seconds: a call that rang out is missed; an answered call a side has gone silent on ends (its length up to when that side
/// was last heard); and a call that may no longer go on ends: the two are no longer friends (an unfriend, a block), an account was
/// locked or deleted, or a device in it was signed out (docs/voice-calls.md, decision 16). Each step also checks what it needs, so this
/// is for what happens while nobody is asking.
/// </summary>
public static class CallSweeper
{
    public static async Task<int> RunOnce(GomDbContext db, CallRelay relay, LiveDelivery live, Push.PushQueue push, DateTimeOffset now, CallOptions o, CancellationToken ct)
    {
        var count = 0;
        // A login is asked for just before calling or answering; one still unclaimed after a whole ring (and some slack) never will be.
        relay.RevokeUnclaimed(now.AddSeconds(-(o.RingSeconds + 15)));
        // Logins of a call that ended without this server knowing (a race with a fresh login, a call deleted with an account).
        var holding = relay.HoldingLogins();
        if (holding.Count > 0)
        {
            var going = await db.Calls.Where(k => holding.Contains(k.Id) && k.State != CallState.Ended).Select(k => k.Id).ToListAsync(ct);
            var inRooms = await db.RoomParties.Where(r => holding.Contains(r.UserId)).Select(r => r.UserId).ToListAsync(ct);
            foreach (var id in holding.Except(going).Except(inRooms)) relay.Forget(id);
        }
        var rangOut = now.AddSeconds(-o.RingSeconds);
        foreach (var id in await db.Calls.Where(k => k.State == CallState.Ringing && k.CreatedAt <= rangOut).Select(k => k.Id).ToListAsync(ct))
            if (await CallRecords.EndAsync(db, relay, live, push, id, CallOutcome.Missed, now, ct)) count++;

        var silent = now.AddSeconds(-o.SilentSeconds);
        foreach (var k in await db.Calls.Where(k => k.State == CallState.Active && (k.CallerSeenAt <= silent || k.CalleeSeenAt <= silent))
                     .Select(k => new { k.Id, k.CallerSeenAt, k.CalleeSeenAt }).ToListAsync(ct))
        {
            var last = k.CallerSeenAt < k.CalleeSeenAt ? k.CallerSeenAt!.Value : k.CalleeSeenAt!.Value;
            if (await CallRecords.EndAsync(db, relay, live, push, k.Id, CallOutcome.Completed, last, ct)) count++;
        }

        var broken = await (
            from k in db.Calls
            where k.State != CallState.Ended
            let friends = db.Friendships.Any(f => f.Status == FriendStatus.Accepted
                && ((f.UserLow == k.CallerId && f.UserHigh == k.CalleeId) || (f.UserLow == k.CalleeId && f.UserHigh == k.CallerId)))
            let people = db.Users.Unlocked().Count(u => u.Id == k.CallerId || u.Id == k.CalleeId) == 2
            let callerDevice = db.Sessions.Any(s => s.Id == k.CallerSessionId && s.RevokedAt == null && s.ExpiresAt > now)
            let calleeDevice = k.AnswerSessionId == null || db.Sessions.Any(s => s.Id == k.AnswerSessionId && s.RevokedAt == null && s.ExpiresAt > now)
            where !friends || !people || !callerDevice || !calleeDevice
            select new { k.Id, k.State }).ToListAsync(ct);
        foreach (var k in broken)
            if (await CallRecords.EndAsync(db, relay, live, push, k.Id, k.State == CallState.Active ? CallOutcome.Completed : CallOutcome.Failed, now, ct)) count++;
        return count + await Social.Rooms.Sweep(db, relay, live, now, o, ct);
    }
}
