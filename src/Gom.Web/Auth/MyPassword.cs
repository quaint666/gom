using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>The signed-in person's password, asked again.</summary>
public static class MyPassword
{
    /// <summary>
    /// Checks the signed-in person's own password before a change only they should make; null when it is right, else the answer to give.
    /// A stolen session must not be a free way to guess the password, so wrong ones count in the sign-in throttle.
    /// </summary>
    internal static async Task<IResult?> Check(HttpContext http, GomDbContext db, PasswordService passwords, HashLimiter limiter,
        SignInThrottle throttle, string password, CancellationToken ct)
    {
        var gomId = http.User.FindFirst(GomClaims.GomId)!.Value;
        var ip = http.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var wait = throttle.Begin(ip, gomId);
        if (wait > TimeSpan.Zero)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString();
            return Results.Json(new { error = "too_many_attempts" }, statusCode: StatusCodes.Status429TooManyRequests);
        }

        var me = GomClaims.User(http.User);
        var stored = await db.Users.Where(u => u.Id == me).Select(u => u.PasswordHash).SingleAsync(ct);
        var check = await limiter.RunAsync(() => passwords.Verify(stored, password));
        if (check is null) { throttle.Undo(ip, gomId); return Results.StatusCode(StatusCodes.Status503ServiceUnavailable); }
        // A wrong password was counted by Begin already; a right one takes its count back.
        if (check == PasswordCheck.Wrong) return Results.BadRequest(new { error = "wrong_password" });
        throttle.Succeeded(ip, gomId);
        return null;
    }
}
