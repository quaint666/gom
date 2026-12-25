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
        var (refused, proof) = await NewPassword.Prove(http, db, passwords, limiter, throttle, clock, request.Current, request.Password, request.Code, ct);
        if (proof is null) return refused!;
        var me = GomClaims.User(http.User);
        var (wrong, nextBackup) = await proof.TakeCode(http, db, keys, log, clock.GetUtcNow(), ct);
        if (wrong is not null) return wrong;

        if (await NewSession.ChangeSignIn(http, db, sockets, log, notices, clock.GetUtcNow(), AccountEvent.PasswordChanged,
            async () =>
            {
                await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, proof.Hash), ct);
                await DeviceCookie.ForgetOthers(http, db, me, ct);
                return null;
            }, ct) is { } ended)
            return ended;
        log.Write("password_changed", "ok", me, proof.Factor);
        return nextBackup is { } backup ? Results.Ok(new { backupCode = backup }) : Results.NoContent();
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
