using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>
/// Screen sharing in a call. A screen is a second picture stream, in the first offer and empty until someone shares, so it is offered
/// only when every device that would ring can show it.
/// </summary>
public static partial class CallEndpoints
{
    /// <summary>Whether every device of theirs that would ring shows a shared screen: their open pages that take calls, and their apps.</summary>
    private static async Task<bool> ShowsScreen(GomDbContext db, CallRelay relay, Guid person, DateTimeOffset now, CancellationToken ct) =>
        relay.PagesTakeScreen(person) && !await (
            from s in db.Sessions
            where s.UserId == person && s.RevokedAt == null && s.ExpiresAt > now
            join d in db.FcmDevices on s.Id equals d.SessionId
            where !d.Screen
            select d.Id).AnyAsync(ct);
}
