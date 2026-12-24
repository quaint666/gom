using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>The cards about one's own account: the list, "OK" and "It was me", and "Not me".</summary>
public static class AccountNoticeEndpoints
{
    public sealed record NotMeRequest(string? Password);

    public static void MapAccountNotices(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/me/notices", List).RequireAuthorization();
        app.MapPost("/api/me/notices/{id:guid}/ok", Dismiss).RequireAuthorization();
        app.MapPost("/api/me/notices/{id:guid}/not-me", NotMe).RequireAuthorization();
    }

    private static async Task<IResult> List(HttpContext http, AccountNotices notices, CancellationToken ct)
    {
        var rows = await notices.VisibleTo(GomClaims.User(http.User), GomClaims.Session(http.User))
            .OrderByDescending(n => n.At).ThenBy(n => n.Id).AsNoTracking().ToListAsync(ct);
        return Results.Ok(rows.Select(n => new { id = n.Id, kind = AccountNotices.Name(n.Kind), device = n.DeviceLabel, at = n.At }));
    }

    private static async Task<IResult> Dismiss(Guid id, HttpContext http, GomDbContext db, AccountNotices notices, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (!await notices.VisibleTo(me, GomClaims.Session(http.User)).AnyAsync(n => n.Id == id, ct)) return Results.NotFound();
        await db.AccountNotices.Where(n => n.Id == id).ExecuteDeleteAsync(ct);
        live.AccountNoticesChanged(me);
        return Results.NoContent();
    }

    /// <summary>
    /// Ends the new session. It takes the password, as ending any other device does: without it an older session left open or
    /// stolen could throw the person out.
    /// </summary>
    private static async Task<IResult> NotMe(Guid id, [FromBody] NotMeRequest request, HttpContext http, GomDbContext db, AccountNotices notices,
        PasswordService passwords, HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets, LiveDelivery live,
        AuthLog log, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var about = await notices.VisibleTo(me, GomClaims.Session(http.User))
            .Where(n => n.Id == id && n.Kind == AccountEvent.SignIn).Select(n => new { n.SessionId }).SingleOrDefaultAsync(ct);
        if (about?.SessionId is not { } session) return Results.NotFound();
        if (string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "missing_fields" });
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, clock, request.Password, ct) is { } refused) return refused;

        // It may have ended by itself already: the person still gets to change the password.
        if (await AuthEndpoints.End(db, me, session, clock.GetUtcNow(), ct))
        {
            sockets.CloseSession(session);
            log.Write("session_ended", "not_me", me);
        }
        await db.AccountNotices.Where(n => n.Id == id).ExecuteDeleteAsync(ct);
        live.AccountNoticesChanged(me);
        return Results.NoContent();
    }
}
