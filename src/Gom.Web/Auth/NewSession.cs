using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>Signing a person in on a device, and replacing or ending what it held.</summary>
public static class NewSession
{
    /// <summary>How often a session's use is written down, at most.</summary>
    internal static readonly TimeSpan SeenEvery = TimeSpan.FromDays(1);

    /// <summary>
    /// When a session used now runs out. The use written down may be <see cref="SeenEvery"/> behind the last one, so that much is added:
    /// a device used at least every <c>SessionDays</c> stays signed in (ACC-8).
    /// </summary>
    internal static DateTimeOffset ExpiresFor(DateTimeOffset now, DateTimeOffset createdAt, AuthOptions options)
    {
        var expires = now.AddDays(options.SessionDays) + SeenEvery;
        var latest = options.SessionMaxDays > 0 ? createdAt.AddDays(options.SessionMaxDays) : DateTimeOffset.MaxValue;
        return expires < latest ? expires : latest;
    }

    /// <summary>Adds a new session for the user to the context; the caller saves it, then sets the cookie.</summary>
    internal static (string Token, DateTimeOffset Expires, Guid Id, string Device) Start(HttpContext http, GomDbContext db, Guid userId, DateTimeOffset now, AuthOptions options)
    {
        var issued = Tokens.New();
        var expires = ExpiresFor(now, now, options);
        var id = Guid.NewGuid();
        var device = DeviceLabel.From(http.Request.Headers.UserAgent.ToString());
        db.Sessions.Add(new Session
        {
            Id = id, UserId = userId, TokenHash = issued.Hash,
            DeviceLabel = device,
            CreatedAt = now, LastSeenAt = now, ExpiresAt = expires,
        });
        return (issued.Token, expires, id, device);
    }

    /// <summary>The live session this browser came in with, if any.</summary>
    internal static async Task<Guid?> Held(HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (!http.Request.Cookies.TryGetValue(SessionCookie.Name, out var token) || string.IsNullOrEmpty(token)) return null;
        var hash = Tokens.Hash(token);
        return await db.Sessions.Where(s => s.TokenHash == hash && s.RevokedAt == null).Select(s => (Guid?)s.Id).SingleOrDefaultAsync(ct);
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
    /// else is signed in as them is signed out, and this device stays, under a new token. The person is told (ACC-28), the devices
    /// being signed out too. Null when done. When this session was ended meanwhile, or <paramref name="change"/> refuses, that answer
    /// is given and nothing is changed.
    /// </summary>
    internal static async Task<IResult?> ChangeSignIn(HttpContext http, GomDbContext db, ConnectionRegistry sockets, AuthLog log, AccountNotices notices,
        DateTimeOffset now, AccountEvent what, Func<Task<IResult?>> change, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var here = GomClaims.Session(http.User);
        var issued = Tokens.New();
        var devices = await notices.Devices(me, here, now, ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // The person first, then the session, the order a reset takes them in. A reset or another change that got here first has
        // ended this session, and then nothing of this one is written.
        await Locks.Person(db, me, ct);
        var kept = await db.Sessions.Where(s => s.Id == here && s.RevokedAt == null).ExecuteUpdateAsync(s => s.SetProperty(x => x.TokenHash, issued.Hash), ct);
        if (kept == 0) return Results.Unauthorized();
        if (await change() is { } refused) return refused;
        var ended = await db.Sessions.Where(s => s.UserId == me && s.Id != here && s.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
        var expires = await db.Sessions.Where(s => s.Id == here).Select(s => s.ExpiresAt).SingleAsync(ct);
        var notice = await notices.Add(me, what, here, now, ct);
        await tx.CommitAsync(ct);

        notices.Tell(notice, devices);
        sockets.CloseUser(me, here);
        if (ended > 0) log.Write("session_ended", "sign_in_changed", me);
        SessionCookie.Set(http.Response, issued.Token, expires);
        return null;
    }
}
