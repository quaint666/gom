using Gom.Web.Chat.Live;
using System.Security.Cryptography;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using QRCoder;

namespace Gom.Web.Auth;

/// <summary>
/// Two-step sign-in, each person's own choice: after the password, a 6-digit code from an authenticator app (<see cref="Totp"/>).
/// Turning it on or off takes the password and a code, so a session left open somewhere cannot lock its owner out or take it away.
/// One backup code (<see cref="BackupCode"/>) stands in for a lost phone; without that either, the owner's reset link can turn it off
/// for a member, and the server command <c>--two-step-off</c> does it for the owner.
/// </summary>
public static class TwoStepEndpoints
{
    public sealed record TurnOnRequest(string? Key, string? Code, string? Password);
    public sealed record TurnOffRequest(string? Code, string? Password);
    public sealed record BackupCodeRequest(string? Code, string? Password);
    /// <summary>Whether a code was taken; when it was the backup code, the one that replaces it.</summary>
    public sealed record Taken(bool Ok, string? NextBackup = null);

    public static void MapTwoStep(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/me/two-step/new", NewKey).RequireAuthorization();
        app.MapPut("/api/me/two-step", TurnOn).RequireAuthorization();
        app.MapPost("/api/me/two-step/off", TurnOff).RequireAuthorization();
        app.MapPost("/api/me/two-step/backup-code", NewBackupCode).RequireAuthorization();
    }

    /// <summary>
    /// A fresh key to add to an authenticator app: typed in, opened (on a phone), or scanned (the QR code, a PNG). Nothing is kept: it
    /// comes back with the first code, in <see cref="TurnOn"/>.
    /// </summary>
    private static IResult NewKey(HttpContext http)
    {
        var key = Totp.NewKey();
        var uri = Totp.Uri(http.User.FindFirst(GomClaims.GomId)!.Value, key);
        using var data = QRCodeGenerator.GenerateQrCode(uri, QRCodeGenerator.ECCLevel.M);
        var png = new PngByteQRCode(data).GetGraphic(6);
        http.Response.Headers.CacheControl = "no-store";
        return Results.Ok(new { key = Totp.Base32(key), uri, qr = "data:image/png;base64," + Convert.ToBase64String(png) });
    }

    private static async Task<IResult> TurnOn(TurnOnRequest request, HttpContext http, GomDbContext db, PasswordService passwords, TwoStepKeys keys,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets, AuthLog log, AccountNotices notices, CancellationToken ct)
    {
        if (request.Key is null || request.Code is null || string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "missing_fields" });
        var key = Totp.FromBase32(request.Key);
        if (key is null) return Results.BadRequest(new { error = "invalid_code" });
        var me = GomClaims.User(http.User);
        var (refused, attempt) = await MyPassword.Begin(http, db, passwords, limiter, throttle, clock, request.Password, ct);
        if (refused is not null) return refused;
        if (await db.Users.AnyAsync(u => u.Id == me && u.TwoStepKey != null, ct)) { await attempt.Undo(ct); return Results.Conflict(new { error = "two_step_on" }); }
        if (Totp.Match(key, request.Code, clock.GetUtcNow(), 0) is not { } step) { log.Write("code_check", "wrong_code", me, "password+code"); return Results.BadRequest(new { error = "invalid_code" }); }
        await attempt.Succeeded(ct);
        var backup = BackupCode.New();
        if (await NewSession.ChangeSignIn(http, db, sockets, log, notices, clock.GetUtcNow(), AccountEvent.TwoStepOn,
            async () =>
            {
                await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, keys.Seal(key, me))
                    .SetProperty(u => u.TwoStepLastStep, step).SetProperty(u => u.TwoStepBackupHash, BackupCode.Hash(backup)), ct);
                return null;
            }, ct) is { } ended) return ended;
        log.Write("two_step_on", "ok", me, "password+code");
        return Results.Ok(new { backupCode = backup });
    }

    private static async Task<IResult> TurnOff(TurnOffRequest request, HttpContext http, GomDbContext db, PasswordService passwords, TwoStepKeys keys,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets, AuthLog log, AccountNotices notices, CancellationToken ct)
    {
        if (request.Code is null || string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "missing_fields" });
        var me = GomClaims.User(http.User);
        var (refused, attempt) = await MyPassword.Begin(http, db, passwords, limiter, throttle, clock, request.Password, ct);
        if (refused is not null) return refused;
        if (!await db.Users.AnyAsync(u => u.Id == me && u.TwoStepKey != null, ct)) { await attempt.Succeeded(ct); return Results.NoContent(); }
        // Without two-step the password is all there is, so it has to be long enough for that first.
        if (PasswordPolicy.Length(request.Password) < PasswordPolicy.MinLength)
        {
            await attempt.Undo(ct);   // the password was right: being told to change it is not a wrong try
            return Results.BadRequest(new { error = "password_short_for_two_step_off" });
        }
        if (!(await Take(db, keys, me, request.Code, clock.GetUtcNow(), ct)).Ok) { log.Write("code_check", "wrong_code", me, AuthLog.With(request.Code)); return Results.BadRequest(new { error = "invalid_code" }); }
        await attempt.Succeeded(ct);
        if (await NewSession.ChangeSignIn(http, db, sockets, log, notices, clock.GetUtcNow(), AccountEvent.TwoStepOff,
            async () =>
            {
                await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, (byte[]?)null)
                    .SetProperty(u => u.TwoStepLastStep, 0L).SetProperty(u => u.TwoStepBackupHash, (byte[]?)null), ct);
                return null;
            }, ct) is { } ended) return ended;
        log.Write("two_step_off", "ok", me, AuthLog.With(request.Code));
        return Results.NoContent();
    }

    /// <summary>A new backup code for someone with two-step on; the one before stops working.</summary>
    private static async Task<IResult> NewBackupCode(BackupCodeRequest request, HttpContext http, GomDbContext db, PasswordService passwords, TwoStepKeys keys,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, AuthLog log, CancellationToken ct)
    {
        if (request.Code is null || string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "missing_fields" });
        var me = GomClaims.User(http.User);
        var (refused, attempt) = await MyPassword.Begin(http, db, passwords, limiter, throttle, clock, request.Password, ct);
        if (refused is not null) return refused;
        if (!await db.Users.AnyAsync(u => u.Id == me && u.TwoStepKey != null, ct)) { await attempt.Undo(ct); return Results.Conflict(new { error = "two_step_off" }); }
        if (!(await Take(db, keys, me, request.Code, clock.GetUtcNow(), ct)).Ok) { log.Write("code_check", "wrong_code", me, AuthLog.With(request.Code)); return Results.BadRequest(new { error = "invalid_code" }); }
        await attempt.Succeeded(ct);
        var backup = BackupCode.New();
        await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepBackupHash, BackupCode.Hash(backup)), ct);
        log.Write("backup_code_made", "ok", me, AuthLog.With(request.Code));
        return Results.Ok(new { backupCode = backup });
    }

    /// <summary>
    /// Takes a code for this person once: the phone's 6 digits, or the backup code, which is replaced in the same statement that
    /// takes it (<see cref="Use"/> does the same for a phone code). So of two tries with the same code exactly one gets through.
    /// </summary>
    public static async Task<Taken> Take(GomDbContext db, TwoStepKeys keys, Guid userId, string? code, DateTimeOffset now, CancellationToken ct)
    {
        var row = await db.Users.Where(u => u.Id == userId).Select(u => new { u.TwoStepKey, u.TwoStepLastStep, u.TwoStepBackupHash }).SingleAsync(ct);
        if (BackupCode.Read(code) is { } typed)
        {
            var held = row.TwoStepBackupHash;
            if (held is null || !CryptographicOperations.FixedTimeEquals(held, BackupCode.Hash(typed))) return new Taken(false);
            var next = BackupCode.New();
            var taken = await db.Users.Where(u => u.Id == userId && u.TwoStepBackupHash == held)
                .ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepBackupHash, BackupCode.Hash(next)), ct) == 1;
            return taken ? new Taken(true, next) : new Taken(false);
        }
        if (row.TwoStepKey is null || keys.Open(row.TwoStepKey, userId) is not { } key) return new Taken(false);
        return new Taken(await Use(db, userId, key, row.TwoStepLastStep, code, now, ct));
    }

    /// <summary>A phone code's step is written down only if it is later than the last one used.</summary>
    public static async Task<bool> Use(GomDbContext db, Guid userId, byte[] key, long lastUsed, string? code, DateTimeOffset now, CancellationToken ct)
    {
        if (Totp.Match(key, code, now, lastUsed) is not { } step) return false;
        return await db.Users.Where(u => u.Id == userId && u.TwoStepLastStep < step)
            .ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepLastStep, step), ct) == 1;
    }

    /// <summary>The server command for an owner who lost their phone: <c>--two-step-off gomId</c>. Returns what to print.</summary>
    public static async Task<string> TurnOffFromCommand(GomDbContext db, string? gomId, DateTimeOffset now, AuthLog log, CancellationToken ct)
    {
        var id = gomId?.Trim().ToLowerInvariant();
        if (!GomId.IsValid(id)) return "Usage: --two-step-off <gomId>";
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var changed = await db.Users.Where(u => u.GomId == id && u.TwoStepKey != null)
            .ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, (byte[]?)null).SetProperty(u => u.TwoStepLastStep, 0L)
                .SetProperty(u => u.TwoStepBackupHash, (byte[]?)null), ct);
        if (changed == 1)
        {
            // Told in Gom only: a command has nothing to send a notification with.
            var user = await db.Users.Where(u => u.GomId == id).Select(u => u.Id).SingleAsync(ct);
            db.AccountNotices.Add(new AccountNotice { Id = Guid.NewGuid(), UserId = user, Kind = AccountEvent.TwoStepOff, At = now });
            await db.SaveChangesAsync(ct);
            // Signed out everywhere (ACC-10): the lost phone may be signed in. The running server closes their sockets at its next check.
            var ended = await db.Sessions.Where(s => s.UserId == user && s.RevokedAt == null).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
            await tx.CommitAsync(ct);
            log.Write("two_step_off", "ok", user, "server_command");
            if (ended > 0) log.Write("session_ended", "sign_in_changed", user);
        }
        return changed == 1 ? $"Two-step sign-in is now off for {id}. It is signed out everywhere." : $"{id} has no two-step sign-in on (or no such account).";
    }
}
