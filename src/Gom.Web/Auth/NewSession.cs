using Gom.Web.Data;

namespace Gom.Web.Auth;

/// <summary>Signing a person in on a device.</summary>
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
}
