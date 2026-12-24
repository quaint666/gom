using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>Signing a person in on a device, and replacing or ending what it held.</summary>
public static class NewSession
{
    /// <summary>Adds a new session for the user to the context; the caller saves it, then sets the cookie.</summary>
    internal static (string Token, DateTimeOffset Expires) Start(HttpContext http, GomDbContext db, Guid userId, DateTimeOffset now, AuthOptions options)
    {
        var issued = Tokens.New();
        var expires = now.AddDays(options.SessionDays);
        db.Sessions.Add(new Session
        {
            Id = Guid.NewGuid(), UserId = userId, TokenHash = issued.Hash,
            DeviceLabel = DeviceLabel.From(http.Request.Headers.UserAgent.ToString()),
            CreatedAt = now, LastSeenAt = now, ExpiresAt = expires,
        });
        return (issued.Token, expires);
    }

    /// <summary>
    /// Ends the session this browser came in with, once a new one has taken its place: nothing holds its cookie any more, so
    /// it must not stay live. Its encryption device is not removed: the new session takes it.
    /// </summary>
    internal static async Task EndHeld(HttpContext http, GomDbContext db, ConnectionRegistry sockets, AuthLog log, DateTimeOffset now, CancellationToken ct)
    {
        if (!http.Request.Cookies.TryGetValue(SessionCookie.Name, out var token) || string.IsNullOrEmpty(token)) return;
        var hash = Tokens.Hash(token);
        var held = await db.Sessions.Where(s => s.TokenHash == hash && s.RevokedAt == null).Select(s => new { s.Id, s.UserId }).SingleOrDefaultAsync(ct);
        if (held is null) return;
        var id = held.Id;
        await db.Sessions.Where(s => s.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
        sockets.CloseSession(id);
        log.Write("session_ended", "replaced", held.UserId);
    }

    /// <summary>
    /// Makes a change to how the signed-in person signs in (<paramref name="change"/>, in one transaction with the rest): whoever
    /// else is signed in as them is signed out, and this device stays, under a new token.
    /// </summary>
    internal static async Task ChangeSignIn(HttpContext http, GomDbContext db, ConnectionRegistry sockets, AuthLog log, DateTimeOffset now,
        Func<Task> change, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var here = GomClaims.Session(http.User);
        var issued = Tokens.New();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await change();
        var ended = await db.Sessions.Where(s => s.UserId == me && s.Id != here && s.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
        await db.Sessions.Where(s => s.Id == here).ExecuteUpdateAsync(s => s.SetProperty(x => x.TokenHash, issued.Hash), ct);
        var expires = await db.Sessions.Where(s => s.Id == here).Select(s => s.ExpiresAt).SingleAsync(ct);
        await tx.CommitAsync(ct);

        sockets.CloseUser(me, here);
        if (ended > 0) log.Write("session_ended", "sign_in_changed", me);
        SessionCookie.Set(http.Response, issued.Token, expires);
    }
}
