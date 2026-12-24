using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>Your own nickname and password, deleting your account (<see cref="AccountDeletion"/>), and the owner switching a member off and on.</summary>
public static class AccountEndpoints
{
    public sealed record NicknameRequest(string? DisplayName);
    public sealed record PasswordRequest(string? Current, string? Password, string? Code = null);
    public sealed record LanguageRequest(string? Language);
    public sealed record PaletteRequest(string? Palette);
    public sealed record PatternRequest(string? Pattern);
    public sealed record AboutRequest(string? About);

    public static void MapAccount(this IEndpointRouteBuilder app)
    {
        app.MapPatch("/api/me", ChangeNickname).RequireAuthorization();
        app.MapPut("/api/me/about", ChangeAbout).RequireAuthorization();
        app.MapPut("/api/me/password", ChangePassword).RequireAuthorization();
        app.MapPut("/api/me/language", ChangeLanguage).RequireAuthorization();
        app.MapPut("/api/me/palette", ChangePalette).RequireAuthorization();
        app.MapPut("/api/me/pattern", ChangePattern).RequireAuthorization();
        app.MapDelete("/api/me", AccountDeletion.Delete).RequireAuthorization();

        var owner = app.MapGroup("/api/users").RequireAuthorization("Owner");
        owner.MapPost("/{gomId}/disable", Disable);
        owner.MapPost("/{gomId}/enable", Enable);
    }

    /// <summary>"Giới thiệu"; nothing takes it away. The answer is the text as kept.</summary>
    private static async Task<IResult> ChangeAbout(AboutRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (!About.TryClean(request.About, out var about)) return Results.BadRequest(new { error = "invalid_about" });
        var me = GomClaims.User(http.User);
        await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.About, about), ct);
        return Results.Ok(new { about });
    }

    /// <summary>The person's language, for their pages on every device and for what their notifications say.</summary>
    private static async Task<IResult> ChangeLanguage(LanguageRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (request.Language is not { } language || !ServerText.Languages.Contains(language)) return Results.BadRequest(new { error = "invalid_language" });
        var me = GomClaims.User(http.User);
        await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.Language, language), ct);
        return Results.NoContent();
    }

    /// <summary>The colour of the person's pages, on every device.</summary>
    private static async Task<IResult> ChangePalette(PaletteRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (request.Palette is not { } palette || !Chat.Appearance.Palettes.Contains(palette)) return Results.BadRequest(new { error = "invalid_palette" });
        var me = GomClaims.User(http.User);
        await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.Palette, palette), ct);
        return Results.NoContent();
    }

    /// <summary>The background behind the person's messages, on every device.</summary>
    private static async Task<IResult> ChangePattern(PatternRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (request.Pattern is not { } pattern || !Chat.Appearance.Patterns.Contains(pattern)) return Results.BadRequest(new { error = "invalid_pattern" });
        var me = GomClaims.User(http.User);
        await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.Pattern, pattern), ct);
        return Results.NoContent();
    }

    private static async Task<IResult> ChangeNickname(NicknameRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var gomId = http.User.FindFirst(GomClaims.GomId)!.Value;
        var name = DisplayName.Normalize(request.DisplayName, gomId);
        if (name is null) return Results.BadRequest(new { error = "invalid_display_name" });

        var me = GomClaims.User(http.User);
        await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisplayName, name), ct);
        return Results.Ok(new { id = me, gomId, displayName = name, isOwner = http.User.FindFirst(GomClaims.IsOwner)!.Value == "true" });
    }

    private static async Task<IResult> ChangePassword(PasswordRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        TwoStepKeys keys, HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets,
        AuthLog log, AccountNotices notices, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Current) || request.Password is null) return Results.BadRequest(new { error = "missing_fields" });
        var (refused, attempt) = await MyPassword.Begin(http, db, passwords, limiter, throttle, clock, request.Current, ct);
        if (refused is not null) return refused;
        var me = GomClaims.User(http.User);
        var twoStep = await db.Users.AnyAsync(u => u.Id == me && u.TwoStepKey != null, ct);

        // The rules before the code: a code is good once, and a password that is turned down must not use it up.
        var problem = PasswordPolicy.Check(request.Password, http.User.FindFirst(GomClaims.GomId)!.Value, twoStep);
        var codeMissing = twoStep && string.IsNullOrWhiteSpace(request.Code);
        if (problem != PasswordProblem.None || codeMissing)
        {
            // The password was right. With two-step on it is not the whole proof, so it wipes out nothing counted before.
            if (twoStep) await attempt.Undo(ct); else await attempt.Succeeded(ct);
            // Said apart, so the page names the right length.
            if (problem == PasswordProblem.TooShort && twoStep) return Results.BadRequest(new { error = "password_too_short_two_step" });
            return problem != PasswordProblem.None ? LinkEndpoints.Rejected(problem) : Results.BadRequest(new { error = "code_required" });
        }
        // Hashed before the code is taken: a server too busy to hash must not have used up the backup code.
        var password = request.Password;
        var hash = await limiter.RunAsync(() => (Hash: passwords.Hash(password), Ok: true));
        if (hash is null) { await attempt.Undo(ct); return Results.StatusCode(StatusCodes.Status503ServiceUnavailable); }

        var taken = twoStep ? await TwoStepEndpoints.Take(db, keys, me, request.Code, clock.GetUtcNow(), ct) : new TwoStepEndpoints.Taken(true);
        if (!taken.Ok) { log.Write("code_check", "wrong_code", me, AuthLog.With(request.Code)); return Results.BadRequest(new { error = "invalid_code" }); }
        await attempt.Succeeded(ct);

        if (!await NewSession.ChangeSignIn(http, db, sockets, log, notices, clock.GetUtcNow(), AccountEvent.PasswordChanged,
            async () =>
            {
                await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, hash.Value.Hash), ct);
                await DeviceCookie.ForgetOthers(http, db, me, ct);
            }, ct))
            return Results.Unauthorized();
        log.Write("password_changed", "ok", me, twoStep ? AuthLog.With(request.Code) : "password");
        return taken.NextBackup is { } backup ? Results.Ok(new { backupCode = backup }) : Results.NoContent();
    }

    private static async Task<IResult> Disable(string gomId, GomDbContext db, TimeProvider clock, ConnectionRegistry sockets, AuthLog log, CancellationToken ct)
    {
        var id = gomId.Trim().ToLowerInvariant();
        var target = await db.Users.Where(u => u.GomId == id).Select(u => new { u.Id, u.IsOwner }).SingleOrDefaultAsync(ct);
        if (target is null) return Results.NotFound();
        if (target.IsOwner) return Results.BadRequest(new { error = "cannot_disable_owner" });

        var now = clock.GetUtcNow();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Users.Where(u => u.Id == target.Id && u.DisabledAt == null).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisabledAt, (DateTimeOffset?)now), ct);
        await db.Sessions.Where(s => s.UserId == target.Id && s.RevokedAt == null).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
        await tx.CommitAsync(ct);
        sockets.CloseUser(target.Id);
        log.Write("session_ended", "locked", target.Id);
        return Results.NoContent();
    }

    private static async Task<IResult> Enable(string gomId, GomDbContext db, CancellationToken ct)
    {
        var id = gomId.Trim().ToLowerInvariant();
        var user = await db.Users.Where(u => u.GomId == id).Select(u => new { u.Id, Deleted = u.DeletedAt != null }).SingleOrDefaultAsync(ct);
        if (user is null) return Results.NotFound();
        // A deleted account has no password and no name to come back to.
        if (user.Deleted) return Results.Json(new { error = "account_deleted" }, statusCode: StatusCodes.Status409Conflict);
        await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisabledAt, (DateTimeOffset?)null), ct);
        return Results.NoContent();
    }
}
