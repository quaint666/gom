using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>
/// Marks a browser that has signed someone in, so its tries are counted apart from a stranger's (ACC-6). It signs nobody in. One
/// cookie per browser, whoever uses it; a new value at each sign-in; only its hash is kept.
/// </summary>
public static class DeviceCookie
{
    public const string Name = "__Host-gom_device";
    /// <summary>The longest a browser keeps a cookie.</summary>
    public const int Days = 400;

    /// <summary>What this request's device is called for this person: the hash of its cookie, or "" if it never signed them in.</summary>
    public static async Task<string> KnownAs(HttpContext http, GomDbContext db, Guid? userId, CancellationToken ct)
    {
        if (Hash(http) is not { } hash) return "";
        // Asked even for nobody, so an ID with no account costs the same time as one with.
        var id = userId ?? Guid.Empty;
        return await db.KnownDevices.AnyAsync(d => d.UserId == id && d.TokenHash == hash, ct) ? Convert.ToBase64String(hash) : "";
    }

    /// <summary>This browser has signed this person in: it gets a new cookie, and whoever it was known to still knows it.</summary>
    public static async Task Remember(HttpContext http, GomDbContext db, Guid userId, DateTimeOffset now, CancellationToken ct)
    {
        var issued = Tokens.New();
        if (Hash(http) is { } old)
        {
            await db.KnownDevices.Where(d => d.TokenHash == old).ExecuteUpdateAsync(s => s.SetProperty(d => d.TokenHash, issued.Hash), ct);
            // The counts move with it: a new cookie is not a fresh start for anyone who shares the browser.
            var (before, after) = (Convert.ToBase64String(old), Convert.ToBase64String(issued.Hash));
            await db.SignInCounts.Where(c => c.Device == before).ExecuteUpdateAsync(s => s.SetProperty(c => c.Device, after), ct);
        }
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO known_devices (user_id, token_hash, last_seen_at) VALUES ({userId}, {issued.Hash}, {now})
            ON CONFLICT (user_id, token_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at
            """, ct);
        Send(http, issued.Token, now);
    }

    /// <summary>After a password changed: every device the account knew counts as a stranger again, but this browser (ACC-10).</summary>
    public static Task ForgetOthers(HttpContext http, GomDbContext db, Guid userId, CancellationToken ct)
    {
        var here = Hash(http) ?? [];
        return db.KnownDevices.Where(d => d.UserId == userId && d.TokenHash != here).ExecuteDeleteAsync(ct);
    }

    /// <summary>A device still in use stays known, under the cookie it has. One that is not known does not become so here.</summary>
    public static async Task Keep(HttpContext http, GomDbContext db, Guid userId, DateTimeOffset now, CancellationToken ct)
    {
        if (Hash(http) is not { } hash) return;
        if (await db.KnownDevices.Where(d => d.UserId == userId && d.TokenHash == hash).ExecuteUpdateAsync(s => s.SetProperty(d => d.LastSeenAt, now), ct) > 0)
            Send(http, http.Request.Cookies[Name]!, now);
    }

    private static void Send(HttpContext http, string token, DateTimeOffset now) =>
        http.Response.Cookies.Append(Name, token, new CookieOptions
        {
            HttpOnly = true, Secure = true, SameSite = SameSiteMode.Lax, Path = "/", Expires = now.AddDays(Days),
        });

    private static byte[]? Hash(HttpContext http) =>
        http.Request.Cookies.TryGetValue(Name, out var token) && !string.IsNullOrEmpty(token) ? Tokens.Hash(token) : null;
}
