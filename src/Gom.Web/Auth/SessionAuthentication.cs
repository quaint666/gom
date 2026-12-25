using System.Security.Claims;
using System.Text.Encodings.Web;
using Gom.Web.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Auth;

public static class GomClaims
{
    public const string Scheme = "gom";
    public const string SessionId = "sid";
    public const string UserId = ClaimTypes.NameIdentifier;
    public const string GomId = "gomid";
    public const string DisplayName = "displayname";
    public const string IsOwner = "isowner";
    public const string ReadReceipts = "receipts";
    /// <summary>Present when two-step sign-in is on; the owner's parts need it.</summary>
    public const string TwoStep = "twostep";
    /// <summary>Only on a request to join: "pending" or "refused". Such a session may use only what the "SignedIn" policy allows.</summary>
    public const string Standing = "standing";
    public const string Pending = "pending", Refused = "refused";

    public static Guid User(ClaimsPrincipal p) => Guid.Parse(p.FindFirstValue(UserId)!);
    public static Guid Session(ClaimsPrincipal p) => Guid.Parse(p.FindFirstValue(SessionId)!);
}

/// <summary>Reads the session cookie, finds the live session and user, and slides the expiry at most once a day.</summary>
public sealed class SessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> schemeOptions, ILoggerFactory logger, UrlEncoder encoder,
    GomDbContext db, TimeProvider clock, IOptions<AuthOptions> auth)
    : AuthenticationHandler<AuthenticationSchemeOptions>(schemeOptions, logger, encoder)
{
    /// <summary>Whose session the cookie held, when they ended it themselves.</summary>
    private Guid? _endedByPerson;

    /// <summary>A device signed out by its person is told so, apart from a session that ran out: it wipes its keys (ACC-31).</summary>
    protected override async Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        await base.HandleChallengeAsync(properties);
        if (_endedByPerson is { } user) await Response.WriteAsJsonAsync(new { error = "ended_by_you", user });
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Cookies.TryGetValue(SessionCookie.Name, out var token) || string.IsNullOrEmpty(token))
            return AuthenticateResult.NoResult();

        var hash = Tokens.Hash(token);
        var now = clock.GetUtcNow();
        var found = await (
            from s in db.Sessions
            join u in db.Users.Unlocked() on s.UserId equals u.Id
            where s.TokenHash == hash && s.RevokedAt == null && s.ExpiresAt > now
            select new { Session = s, User = u }).SingleOrDefaultAsync(Context.RequestAborted);
        if (found is null)
        {
            _endedByPerson = await db.Sessions.Where(s => s.TokenHash == hash && s.EndedByPerson).Select(s => (Guid?)s.UserId).SingleOrDefaultAsync(Context.RequestAborted);
            return AuthenticateResult.Fail("No live session.");
        }

        var session = found.Session;
        if (now - session.LastSeenAt >= TimeSpan.FromDays(1))
        {
            var o = auth.Value;
            var expires = now.AddDays(o.SessionDays);
            if (o.SessionMaxDays > 0) expires = Min(expires, session.CreatedAt.AddDays(o.SessionMaxDays));
            await db.Sessions.Where(s => s.Id == session.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.LastSeenAt, now).SetProperty(x => x.ExpiresAt, expires), Context.RequestAborted);
            SessionCookie.Set(Response, token, expires);
            await DeviceCookie.Keep(Context, db, found.User.Id, now, Context.RequestAborted);
        }

        var identity = new ClaimsIdentity(
        [
            new Claim(GomClaims.UserId, found.User.Id.ToString()),
            new Claim(GomClaims.SessionId, session.Id.ToString()),
            new Claim(GomClaims.GomId, found.User.GomId),
            new Claim(GomClaims.DisplayName, found.User.DisplayName),
            new Claim(GomClaims.IsOwner, found.User.IsOwner ? "true" : "false"),
            new Claim(GomClaims.ReadReceipts, found.User.ShareReadReceipts ? "true" : "false"),
        ], GomClaims.Scheme);
        if (found.User.TwoStepKey is not null) identity.AddClaim(new Claim(GomClaims.TwoStep, "true"));
        if (found.User.RequestedAt is not null)
            identity.AddClaim(new Claim(GomClaims.Standing, found.User.RefusedAt is null ? GomClaims.Pending : GomClaims.Refused));
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), GomClaims.Scheme));
    }

    /// <summary>A request to join that tries anything else is told why, so the page can show its waiting screen.</summary>
    protected override async Task HandleForbiddenAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = StatusCodes.Status403Forbidden;
        if (Context.User.HasClaim(c => c.Type == GomClaims.Standing)) await Response.WriteAsJsonAsync(new { error = "pending_approval" });
        else if (Context.User.HasClaim(GomClaims.IsOwner, "true") && !Context.User.HasClaim(c => c.Type == GomClaims.TwoStep))
            await Response.WriteAsJsonAsync(new { error = "two_step_required" });
    }

    private static DateTimeOffset Min(DateTimeOffset a, DateTimeOffset b) => a < b ? a : b;
}
