using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>
/// One try at a password (and code), slowed two ways (ACC-6): by <see cref="SignInThrottle"/>, in memory, per address and per ID
/// from the third wrong one; and by a count kept in the database per ID and device, which holds every try after the 10th and 20th
/// wrong one in a row for an hour and refuses them from the 30th. A try is counted before it is checked, so tries sent together
/// cannot all get in; a right one clears the count, one never checked is taken back.
/// </summary>
public static class SignInAttempts
{
    public const int Round = 10;
    public const int Most = 30;
    public static readonly TimeSpan Hold = TimeSpan.FromHours(1);
    /// <summary>A count with no new try for this long is forgotten (<see cref="EndedCleaner"/>), unless it is closed.</summary>
    public const int KeepDays = 365;

    public sealed class Attempt(GomDbContext db, SignInThrottle throttle, string ip, string gomId, string device, string key, bool counted)
    {
        /// <summary>A right password (and code, where one is asked for).</summary>
        public async Task Succeeded(CancellationToken ct)
        {
            throttle.Succeeded(ip, key);
            if (counted) await db.SignInCounts.Where(c => c.GomId == gomId && c.Device == device).ExecuteDeleteAsync(ct);
        }

        /// <summary>Never checked, or only asked for the code: it does not count.</summary>
        public async Task Undo(CancellationToken ct)
        {
            throttle.Undo(ip, key);
            if (!counted) return;
            await db.Database.ExecuteSqlAsync($"""
                UPDATE sign_in_counts SET failures = failures - 1, wait_until = CASE WHEN failures % {Round} = 0 THEN NULL ELSE wait_until END
                WHERE gom_id = {gomId} AND device = {device} AND failures > 0
                """, ct);
            // Nothing left to remember: an outsider's tries that were never checked leave no row behind.
            await db.SignInCounts.Where(c => c.GomId == gomId && c.Device == device && c.Failures == 0).ExecuteDeleteAsync(ct);
        }
    }

    /// <summary>Starts a try, or says why there is none to be had. <paramref name="gomId"/> may be anything typed; only a possible ID is counted.</summary>
    public static async Task<(IResult? Refused, Attempt Attempt)> Begin(HttpContext http, GomDbContext db, SignInThrottle throttle, TimeProvider clock,
        string gomId, string device, CancellationToken ct)
    {
        var ip = http.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var key = device.Length == 0 ? gomId : gomId + "|" + device;
        var counted = GomId.IsValid(gomId);
        var now = clock.GetUtcNow();
        var attempt = new Attempt(db, throttle, ip, gomId, device, key, counted);

        // Looked at before anything is written: a try that is held costs no write.
        if (counted && await Held(http, db, gomId, device, now, ct) is { } held) return (held, attempt);

        var wait = throttle.Begin(ip, key);
        if (wait > TimeSpan.Zero) return (Wait(http, wait), attempt);
        if (!counted) return (null, attempt);

        var until = now + Hold;
        var let = await db.Database.SqlQuery<int>($"""
            INSERT INTO sign_in_counts AS c (gom_id, device, failures, wait_until, last_at) VALUES ({gomId}, {device}, 1, NULL, {now})
            ON CONFLICT (gom_id, device) DO UPDATE SET failures = c.failures + 1, last_at = {now},
                wait_until = CASE WHEN (c.failures + 1) % {Round} = 0 THEN {until} ELSE NULL END
            WHERE c.failures < {Most} AND (c.wait_until IS NULL OR c.wait_until <= {now})
            RETURNING failures AS "Value"
            """).ToListAsync(ct);
        if (let.Count > 0) return (null, attempt);
        // Others sent at the same moment used up what was left.
        throttle.Undo(ip, key);
        return (await Held(http, db, gomId, device, now, ct) ?? Wait(http, TimeSpan.FromSeconds(1)), attempt);
    }

    private static async Task<IResult?> Held(HttpContext http, GomDbContext db, string gomId, string device, DateTimeOffset now, CancellationToken ct)
    {
        var count = await db.SignInCounts.AsNoTracking().SingleOrDefaultAsync(c => c.GomId == gomId && c.Device == device, ct);
        if (count is null) return null;
        if (count.Failures >= Most) return Results.Json(new { error = "sign_in_closed" }, statusCode: StatusCodes.Status403Forbidden);
        return count.WaitUntil > now ? Wait(http, count.WaitUntil.Value - now) : null;
    }

    private static IResult Wait(HttpContext http, TimeSpan wait)
    {
        http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
        return Results.Json(new { error = "too_many_attempts" }, statusCode: StatusCodes.Status429TooManyRequests);
    }

    /// <summary>Whether devices that never signed in to this account are refused.</summary>
    public static Task<bool> Closed(GomDbContext db, string gomId, CancellationToken ct) =>
        db.SignInCounts.AnyAsync(c => c.GomId == gomId && c.Device == "" && c.Failures >= Most, ct);

    public static Task<int> Reopen(GomDbContext db, string gomId, CancellationToken ct) =>
        db.SignInCounts.Where(c => c.GomId == gomId && c.Device == "").ExecuteDeleteAsync(ct);

    /// <summary>The server command for an owner closed out everywhere: <c>--sign-in-reopen gomId</c>. Returns what to print.</summary>
    public static async Task<string> ReopenFromCommand(GomDbContext db, string? gomId, CancellationToken ct)
    {
        var id = gomId?.Trim().ToLowerInvariant();
        if (!GomId.IsValid(id)) return "Usage: --sign-in-reopen <gomId>";
        // Every count: the owner's own browser may be the closed one.
        return await db.SignInCounts.Where(c => c.GomId == id).ExecuteDeleteAsync(ct) > 0 ? $"Sign-in is open again for {id}." : $"{id} had no wrong tries counted.";
    }
}
