using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

public static class AuthEndpoints
{
    public sealed record SignInRequest(string? GomId, string? Password, string? Code = null);

    public static void MapAuth(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/session", SignIn);
        app.MapDelete("/api/session", SignOut).RequireAuthorization("SignedIn");
        app.MapGet("/api/me", async (HttpContext c, GomDbContext db, TimeProvider clock, CancellationToken ct) =>
        {
            var me = GomClaims.User(c.User);
            var row = await db.Users.Where(u => u.Id == me).Select(u => new { u.AvatarId, u.CoverId, u.About, u.Language, u.Palette, u.Pattern, TwoStep = u.TwoStepKey != null, u.TermsVersion }).SingleAsync(ct);
            var now = clock.GetUtcNow();
            // The Android app signed in somewhere and taking calls: a phone's browser then leaves the ringing to it (Settings).
            var appCalls = await (
                from s in db.Sessions
                where s.UserId == me && s.RevokedAt == null && s.ExpiresAt > now
                join d in db.FcmDevices on s.Id equals d.SessionId
                select d.Id).AnyAsync(ct);
            return Results.Ok(new
            {
            id = me,
            gomId = c.User.FindFirst(GomClaims.GomId)!.Value,
            displayName = c.User.FindFirst(GomClaims.DisplayName)!.Value,
            isOwner = c.User.FindFirst(GomClaims.IsOwner)!.Value == "true",
            readReceipts = c.User.FindFirst(GomClaims.ReadReceipts)!.Value == "true",
            appCalls,
            avatar = row.AvatarId,
            cover = row.CoverId,
            about = row.About,
            // The person's language: a page in another one remembers it and reloads.
            language = row.Language,
            // The colour of their pages: a page remembers it for the next one, so it is drawn in it from the first paint.
            palette = row.Palette,
            pattern = row.Pattern,
            // Whether two-step sign-in is on (Settings › Account).
            twoStep = row.TwoStep,
            // The terms, or their newest words, are still to be accepted (TRM-2).
            termsNeeded = row.TermsVersion != Terms.Version,
            // Too many wrong tries: new devices are refused until opened again here (Settings › Account).
            signInClosed = await SignInAttempts.Closed(db, c.User.FindFirst(GomClaims.GomId)!.Value, ct),
            // "member", or for a request to join "pending" or "refused": the page then shows only its waiting screen.
            standing = c.User.FindFirst(GomClaims.Standing)?.Value ?? "member",
            });
        }).RequireAuthorization("SignedIn");
        app.MapPost("/api/me/sign-in/reopen", Reopen).RequireAuthorization();
        app.MapGet("/api/sessions", ListSessions).RequireAuthorization();
        app.MapDelete("/api/sessions/{id:guid}", EndSession).RequireAuthorization();
        app.MapPost("/api/sessions/end-others", EndOthers).RequireAuthorization();
    }

    public sealed record ReopenRequest(string? Password);

    /// <summary>
    /// Lets new devices try again. It takes the password: without it a stolen session could guess, reopen and guess again, for ever.
    /// </summary>
    private static async Task<IResult> Reopen(ReopenRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "missing_fields" });
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, clock, request.Password, ct) is { } refused) return refused;
        var gomId = http.User.FindFirst(GomClaims.GomId)!.Value;
        await SignInAttempts.Reopen(db, gomId, ct);
        throttle.Succeeded(gomId);   // the short wait in memory goes too
        return Results.NoContent();
    }

    private static async Task<IResult> SignIn(
        SignInRequest request, HttpContext http, GomDbContext db, PasswordService passwords, SignInThrottle throttle, TwoStepKeys keys,
        HashLimiter limiter, ConnectionRegistry sockets, AuthLog log, AccountNotices notices, TimeProvider clock, Microsoft.Extensions.Options.IOptions<AuthOptions> options, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.GomId) || string.IsNullOrEmpty(request.Password))
            return Results.BadRequest(new { error = "missing_fields" });

        var gomId = request.GomId.Trim().ToLowerInvariant();
        // Something that cannot be a Gom ID is nobody, without asking the database (a NUL there would be a 500).
        var user = GomId.IsValid(gomId) ? await db.Users.SingleOrDefaultAsync(u => u.GomId == gomId, ct) : null;
        var device = await DeviceCookie.KnownAs(http, db, user?.Id, ct);
        var (refused, attempt) = await SignInAttempts.Begin(http, db, throttle, clock, gomId, device, ct);
        if (refused is not null) { log.Write("sign_in", "held", user?.Id, "password"); return refused; }

        // A missing user is checked against a dummy hash, so the answer takes as long either way.
        var password = request.Password;
        var check = await limiter.RunAsync(() =>
        {
            // A deleted account has no hash, and checking none would answer at once.
            if (user is null || user.PasswordHash.Length == 0) { passwords.BurnTime(password); return PasswordCheck.Wrong; }
            return passwords.Verify(user.PasswordHash, password);
        });
        if (check is null) { await attempt.Undo(ct); return Results.StatusCode(StatusCodes.Status503ServiceUnavailable); }

        // A wrong password was counted when the try began.
        if (user is null || user.DisabledAt is not null || check == PasswordCheck.Wrong)
        {
            log.Write("sign_in", check == PasswordCheck.Wrong ? "wrong_password" : "locked", user?.Id, "password");
            return Results.Json(new { error = "invalid_credentials" }, statusCode: StatusCodes.Status401Unauthorized);
        }

        // Two-step sign-in: the right password asks for the code (not a failed try); a wrong code stays counted, as a wrong password does.
        string? backup = null;
        if (user.TwoStepKey is not null)
        {
            if (string.IsNullOrWhiteSpace(request.Code)) { await attempt.Undo(ct); return Results.Json(new { error = "code_required" }, statusCode: StatusCodes.Status401Unauthorized); }
            var taken = await TwoStepEndpoints.Take(db, keys, user.Id, request.Code, clock.GetUtcNow(), ct);
            if (!taken.Ok)
            {
                log.Write("sign_in", "wrong_code", user.Id, AuthLog.With(request.Code));
                return Results.Json(new { error = "invalid_code" }, statusCode: StatusCodes.Status401Unauthorized);
            }
            backup = taken.NextBackup;
        }

        var now = clock.GetUtcNow();
        (string Token, DateTimeOffset Expires, Guid Id, string Device) started;
        // What was checked above must still hold as the session is added, or a change made meanwhile would miss it.
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Locks.PersonUnchanged(db, user.Id, ct);
            var held = await db.Users.Where(u => u.Id == user.Id).Select(u => new { u.PasswordHash, TwoStep = u.TwoStepKey != null, u.DisabledAt }).SingleAsync(ct);
            if (held.PasswordHash != user.PasswordHash || held.TwoStep != (user.TwoStepKey is not null) || held.DisabledAt is not null)
            {
                log.Write("sign_in", "changed_meanwhile", user.Id, "password");
                return Results.Json(new { error = "invalid_credentials" }, statusCode: StatusCodes.Status401Unauthorized);
            }
            started = NewSession.Start(http, db, user.Id, now, options.Value);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        await attempt.Succeeded(ct);

        if (check == PasswordCheck.OkRehash)
        {
            var fresh = await limiter.RunAsync(() => (Hash: passwords.Hash(password), Ok: true));
            if (fresh is not null)   // only over the one just checked: never over a password set meanwhile
                await db.Users.Where(u => u.Id == user.Id && u.PasswordHash == user.PasswordHash)
                    .ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, fresh.Value.Hash), ct);
        }
        log.Write("sign_in", "ok", user.Id, user.TwoStepKey is null ? "password" : AuthLog.With(request.Code));
        await NewSession.EndHeld(http, db, sockets, log, now, ct);
        await notices.SignedIn(user.Id, started.Id, started.Device, now, ct);
        await DeviceCookie.Remember(http, db, user.Id, now, ct);

        SessionCookie.Set(http.Response, started.Token, started.Expires);
        return Results.Ok(new { id = user.Id, gomId = user.GomId, displayName = user.DisplayName, isOwner = user.IsOwner, backupCode = backup });
    }

    private static async Task<IResult> SignOut(HttpContext http, GomDbContext db, TimeProvider clock, ConnectionRegistry sockets, AuthLog log, CancellationToken ct)
    {
        var sid = GomClaims.Session(http.User);
        var now = clock.GetUtcNow();
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Locks.Person(db, GomClaims.User(http.User), ct);
            await db.Sessions.Where(s => s.Id == sid).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
            await RemoveDevices(db, [sid], now, ct);
            await tx.CommitAsync(ct);
        }
        // Signed in until now, so known from now on: also for a session older than the device cookie.
        await DeviceCookie.Remember(http, db, GomClaims.User(http.User), now, ct);
        sockets.CloseSession(sid);
        log.Write("session_ended", "sign_out", GomClaims.User(http.User));
        SessionCookie.Clear(http.Response);
        return Results.NoContent();
    }

    /// <summary>A person who signs a device out, or ends its session, is done with it: its keys are not taken again (docs/encryption.md §6).</summary>
    private static Task RemoveDevices(GomDbContext db, IReadOnlyCollection<Guid> sessions, DateTimeOffset now, CancellationToken ct) =>
        db.Devices.Where(d => d.SessionId != null && sessions.Contains(d.SessionId.Value) && d.RemovedAt == null).ExecuteUpdateAsync(s => s.SetProperty(d => d.RemovedAt, (DateTimeOffset?)now), ct);

    private static async Task<IResult> ListSessions(HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var current = GomClaims.Session(http.User);
        var now = clock.GetUtcNow();
        var rows = await db.Sessions
            .Where(s => s.UserId == me && s.RevokedAt == null && s.ExpiresAt > now)
            .OrderByDescending(s => s.LastSeenAt)
            .Select(s => new { id = s.Id, deviceLabel = s.DeviceLabel, createdAt = s.CreatedAt, lastSeenAt = s.LastSeenAt, current = s.Id == current })
            .ToListAsync(ct);
        return Results.Ok(rows);
    }

    /// <summary>Ends one of the person's sessions and removes its encryption device; false when it was not live.</summary>
    internal static async Task<bool> End(GomDbContext db, Guid user, Guid session, DateTimeOffset now, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Locks.Person(db, user, ct);
        var ended = await db.Sessions.Where(s => s.Id == session && s.UserId == user && s.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now).SetProperty(x => x.EndedByPerson, true), ct);
        if (ended == 0) return false;
        await RemoveDevices(db, [session], now, ct);
        await tx.CommitAsync(ct);
        return true;
    }

    /// <summary><paramref name="Device"/>: the asking browser's own encryption device, which may not be on this session yet.</summary>
    public sealed record EndSessionRequest(string? Password, Guid? Device = null);

    /// <summary>Signs out every other device at once (ACC-30): the password once, their encryption devices gone in the same step.</summary>
    private static async Task<IResult> EndOthers(EndSessionRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets, AuthLog log, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "missing_fields" });
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, clock, request.Password, ct) is { } refused) return refused;
        var me = GomClaims.User(http.User);
        var current = GomClaims.Session(http.User);
        var now = clock.GetUtcNow();
        List<Guid> others;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Locks.Person(db, me, ct);
            // Ended meanwhile (another device did the same): it ends nobody.
            if (!await db.Sessions.AnyAsync(s => s.Id == current && s.RevokedAt == null, ct)) return Results.Unauthorized();
            others = await SignOutOthers(db, me, current, request.Device, now, ct);
            await tx.CommitAsync(ct);
        }
        foreach (var session in others) sockets.CloseSession(session);
        if (others.Count > 0) log.Write("session_ended", "ended_others", me);
        return Results.Ok(new { ended = others.Count });
    }

    /// <summary>
    /// Ends every session of the person but <paramref name="current"/> as ended by them, and removes their other encryption devices;
    /// gives the sessions that were still live. Run inside the caller's transaction, under the person's lock.
    /// </summary>
    internal static async Task<List<Guid>> SignOutOthers(GomDbContext db, Guid me, Guid current, Guid? keepDevice, DateTimeOffset now, CancellationToken ct)
    {
        var others = await db.Sessions.Where(s => s.UserId == me && s.Id != current && s.RevokedAt == null && s.ExpiresAt > now).Select(s => s.Id).ToListAsync(ct);
        // Also those a password change, a reset or time had ended: a lost device's next call is still told to wipe.
        await db.Sessions.Where(s => s.UserId == me && s.Id != current && !s.EndedByPerson)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, x => x.RevokedAt ?? now).SetProperty(x => x.EndedByPerson, true), ct);
        // By person, not by session: a device outlives the session it was last on. A replaced one is left as it is (E2E-25).
        var keep = keepDevice ?? Guid.Empty;
        await db.Devices.Where(d => d.UserId == me && d.RemovedAt == null && d.RetiredAt == null && d.SessionId != current && d.Id != keep)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.RemovedAt, (DateTimeOffset?)now), ct);
        return others;
    }

    // Ending another device needs the password, so a session left open or stolen cannot throw the person out of the rest. Ending the
    // session in use is signing out and needs none.
    private static async Task<IResult> EndSession(Guid id, [Microsoft.AspNetCore.Mvc.FromBody] EndSessionRequest? request, HttpContext http,
        GomDbContext db, PasswordService passwords, HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets,
        AuthLog log, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (id != GomClaims.Session(http.User))
        {
            if (string.IsNullOrEmpty(request?.Password)) return Results.BadRequest(new { error = "missing_fields" });
            if (await MyPassword.Check(http, db, passwords, limiter, throttle, clock, request.Password, ct) is { } refused) return refused;
        }
        if (!await End(db, me, id, clock.GetUtcNow(), ct)) return Results.NotFound();
        sockets.CloseSession(id);
        log.Write("session_ended", "ended_in_settings", me);
        if (id == GomClaims.Session(http.User)) SessionCookie.Clear(http.Response);
        return Results.NoContent();
    }
}
