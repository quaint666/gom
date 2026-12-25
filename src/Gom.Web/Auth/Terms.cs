using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Auth;

/// <summary>
/// Accepting the terms of use: at joining or asking to join, and once by someone already here. Kept: which version, and when; and
/// when the person agreed to their data leaving Vietnam, which is asked with its own tick (docs/requirements.md, TRM).
/// </summary>
public static class Terms
{
    /// <summary>The date of the terms' words (Scripts/legal/termswords.ts). Raise it with a change people must agree to again.</summary>
    public const string Version = "2026-12-24";

    public sealed record AcceptRequest(string? Version, bool AcceptTerms = false, bool AcceptTransfer = false);

    public static void MapTerms(this IEndpointRouteBuilder app) => app.MapPost("/api/me/terms", Accept).RequireAuthorization("SignedIn");

    /// <summary>
    /// The refusal of an acceptance that did not tick both, or did not name the version in force (TRM-5), else null. Another
    /// version, or none, is a page or app that showed other words: "update_required" makes it read them again.
    /// </summary>
    public static IResult? Refused(bool terms, bool transfer, string? version) =>
        !(terms && transfer) ? Error(StatusCodes.Status400BadRequest, "terms_required")
        : version != Version ? Error(StatusCodes.Status409Conflict, "update_required")
        : null;

    /// <summary>Writes the acceptance on a person about to be saved.</summary>
    public static void Accepted(User user, DateTimeOffset now) => (user.TermsVersion, user.TermsAcceptedAt, user.TransferAcceptedAt) = (Version, now, now);

    private static async Task<IResult> Accept(AcceptRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        if (Refused(request.AcceptTerms, request.AcceptTransfer, request.Version) is { } refused) return refused;
        var me = GomClaims.User(http.User);
        var now = clock.GetUtcNow();
        // Once: a second tap keeps the time of the first.
        await db.Users.Where(u => u.Id == me && u.TermsVersion != Version).ExecuteUpdateAsync(s => s
            .SetProperty(u => u.TermsVersion, Version).SetProperty(u => u.TermsAcceptedAt, (DateTimeOffset?)now).SetProperty(u => u.TransferAcceptedAt, (DateTimeOffset?)now), ct);
        return Results.NoContent();
    }
}
