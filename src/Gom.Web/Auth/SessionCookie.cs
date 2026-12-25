namespace Gom.Web.Auth;

/// <summary>The one cookie. The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.</summary>
public static class SessionCookie
{
    public const string Name = "__Host-gom";

    private static CookieOptions Options(DateTimeOffset? expires) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.Lax,
        Path = "/",
        Expires = expires,
    };

    public static void Set(HttpResponse response, string token, DateTimeOffset expires) =>
        response.Cookies.Append(Name, token, Options(expires));

    /// <summary>Takes the cookie back, and asks the browser to drop what it has cached of the site (ACC-33). Best effort: not every browser does.</summary>
    public static void Clear(HttpResponse response)
    {
        response.Cookies.Delete(Name, Options(null));
        response.Headers["Clear-Site-Data"] = "\"cache\"";
    }
}
