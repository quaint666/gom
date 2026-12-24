using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>The signed-in person's password, asked again.</summary>
public static class MyPassword
{
    /// <summary>
    /// Checks the signed-in person's own password before a change only they should make; null when it is right, else the answer to give.
    /// A stolen session must not be a free way to guess the password, so wrong ones count as they do at sign-in.
    /// </summary>
    internal static async Task<IResult?> Check(HttpContext http, GomDbContext db, PasswordService passwords, HashLimiter limiter,
        SignInThrottle throttle, TimeProvider clock, string password, CancellationToken ct)
    {
        var (refused, attempt) = await Begin(http, db, passwords, limiter, throttle, clock, password, ct);
        if (refused is not null) return refused;
        // With two-step on, the password alone is not the whole proof: it must not wipe out wrong codes counted before.
        var me = GomClaims.User(http.User);
        if (await db.Users.AnyAsync(u => u.Id == me && u.TwoStepKey != null, ct)) await attempt.Undo(ct);
        else await attempt.Succeeded(ct);
        return null;
    }

    /// <summary>The same, where a two-step code is still to be checked: the caller says when the whole try succeeded.</summary>
    internal static async Task<(IResult? Refused, SignInAttempts.Attempt Attempt)> Begin(HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, string password, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var gomId = http.User.FindFirst(GomClaims.GomId)!.Value;
        var device = await DeviceCookie.KnownAs(http, db, me, ct);
        // Without the cookie this session is its own device, never the strangers': its tries must not close sign-in to anyone.
        if (device.Length == 0) device = "session:" + GomClaims.Session(http.User);
        var (refused, attempt) = await SignInAttempts.Begin(http, db, throttle, clock, gomId, device, ct);
        // Asked of the request's own services, so that the callers need not pass it along.
        var log = http.RequestServices.GetRequiredService<AuthLog>();
        if (refused is not null) { log.Write("password_check", "held", me, "password"); return (refused, attempt); }

        var stored = await db.Users.Where(u => u.Id == me).Select(u => u.PasswordHash).SingleAsync(ct);
        var check = await limiter.RunAsync(() => passwords.Verify(stored, password));
        if (check is null) { await attempt.Undo(ct); return (Results.StatusCode(StatusCodes.Status503ServiceUnavailable), attempt); }
        // A wrong password was counted when the try began.
        if (check == PasswordCheck.Wrong) log.Write("password_check", "wrong_password", me, "password");
        return (check == PasswordCheck.Wrong ? Results.BadRequest(new { error = "wrong_password" }) : null, attempt);
    }
}
