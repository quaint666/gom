using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>
/// A change of password by the person themselves: their password now, the rules for the new one and, with two-step on, a code.
/// Proved in two steps, so that the code can be taken last, once nothing else would turn the change down.
/// </summary>
public sealed class NewPassword
{
    private readonly SignInAttempts.Attempt _attempt;
    private readonly string? _code;

    private NewPassword(SignInAttempts.Attempt attempt, bool twoStep, string hash, string? code) =>
        (_attempt, TwoStep, Hash, _code) = (attempt, twoStep, hash, code);

    public string Hash { get; }
    private bool TwoStep { get; }
    /// <summary>What proved it, as the log says it.</summary>
    public string Factor => TwoStep ? AuthLog.With(_code) : "password";

    internal static async Task<(IResult? Refused, NewPassword? Proof)> Prove(HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, string current, string password, string? code, CancellationToken ct)
    {
        var (refused, attempt) = await MyPassword.Begin(http, db, passwords, limiter, throttle, clock, current, ct);
        if (refused is not null) return (refused, null);
        var me = GomClaims.User(http.User);
        var twoStep = await db.Users.AnyAsync(u => u.Id == me && u.TwoStepKey != null, ct);

        // The rules before the code: a code is good once, and a password that is turned down must not use it up.
        var problem = PasswordPolicy.Check(password, http.User.FindFirst(GomClaims.GomId)!.Value, twoStep);
        var codeMissing = twoStep && string.IsNullOrWhiteSpace(code);
        if (problem != PasswordProblem.None || codeMissing)
        {
            // The password was right. With two-step on it is not the whole proof, so it wipes out nothing counted before.
            if (twoStep) await attempt.Undo(ct); else await attempt.Succeeded(ct);
            // Said apart, so the page names the right length.
            if (problem == PasswordProblem.TooShort && twoStep) return (Results.BadRequest(new { error = "password_too_short_two_step" }), null);
            return (problem != PasswordProblem.None ? LinkEndpoints.Rejected(problem) : Results.BadRequest(new { error = "code_required" }), null);
        }
        // Hashed before the code is taken: a server too busy to hash must not have used up the backup code.
        var hash = await limiter.RunAsync(() => (Hash: passwords.Hash(password), Ok: true));
        if (hash is null) { await attempt.Undo(ct); return (Results.StatusCode(StatusCodes.Status503ServiceUnavailable), null); }
        return (null, new NewPassword(attempt, twoStep, hash.Value.Hash, code));
    }

    /// <summary>Uses the code up; with a backup code, gives the one that takes its place.</summary>
    internal async Task<(IResult? Refused, string? NextBackup)> TakeCode(HttpContext http, GomDbContext db, TwoStepKeys keys, AuthLog log,
        DateTimeOffset now, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var taken = TwoStep ? await TwoStepEndpoints.Take(db, keys, me, _code, now, ct) : new TwoStepEndpoints.Taken(true);
        if (!taken.Ok) { log.Write("code_check", "wrong_code", me, AuthLog.With(_code)); return (Results.BadRequest(new { error = "invalid_code" }), null); }
        await _attempt.Succeeded(ct);
        return (null, taken.NextBackup);
    }

    /// <summary>The change was turned down for something else: the password was right, and counts as it did when only asked.</summary>
    internal Task NotUsed(CancellationToken ct) => TwoStep ? _attempt.Undo(ct) : _attempt.Succeeded(ct);
}
