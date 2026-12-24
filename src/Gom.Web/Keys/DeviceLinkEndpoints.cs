using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// Linking a device by QR code, the server's part (docs/encryption.md §5): it passes sealed keys from a device of a person to the
/// session that asked, and can open none of them. Whatever is not theirs, has run out or was used answers 404 "link_gone".
/// </summary>
public static class DeviceLinkEndpoints
{
    /// <summary>HPKE's encapsulated key (32) and the sealed account and backup keys (64) with their tag (16).</summary>
    private const int SealedBytes = 32 + 64 + 16;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record AnswerRequest(string? Sealed);

    public static void MapDeviceLinks(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/keys/link", Open).RequireAuthorization();
        app.MapGet("/api/keys/link/{id:guid}", Take).RequireAuthorization();
        app.MapGet("/api/keys/link/{id:guid}/device", Device).RequireAuthorization();
        app.MapPut("/api/keys/link/{id:guid}", Answer).RequireAuthorization();
    }

    private static IResult Gone() => Error(StatusCodes.Status404NotFound, "link_gone");

    private static IResult Open(HttpContext http, LinkRequests links) =>
        Results.Ok(new { id = links.Open(GomClaims.User(http.User), GomClaims.Session(http.User)), seconds = (int)LinkRequests.Lifetime.TotalSeconds });

    /// <summary>For the session that asked, and no other: the sealed keys once, null while nobody has answered.</summary>
    private static IResult Take(Guid id, HttpContext http, LinkRequests links)
    {
        if (links.Find(id, GomClaims.User(http.User)) is not { } request || request.Session != GomClaims.Session(http.User)) return Gone();
        var sealedKeys = links.Take(id, request);
        return Results.Ok(new { @sealed = sealedKeys is null ? null : Convert.ToBase64String(sealedKeys) });
    }

    /// <summary>For the device that scanned: what the server calls the one asking, to be shown before anything is sent.</summary>
    private static async Task<IResult> Device(Guid id, HttpContext http, GomDbContext db, LinkRequests links, CancellationToken ct)
    {
        if (Other(id, http, links) is not { } request) return Gone();
        var label = await db.Sessions.Where(s => s.Id == request.Session && s.RevokedAt == null).Select(s => s.DeviceLabel).SingleOrDefaultAsync(ct);
        return label is null ? Gone() : Results.Ok(new { device = label });
    }

    private static async Task<IResult> Answer(Guid id, AnswerRequest body, HttpContext http, GomDbContext db, LinkRequests links, CancellationToken ct)
    {
        var buffer = new byte[SealedBytes + 2];
        if (body.Sealed is null || !Convert.TryFromBase64String(body.Sealed, buffer, out var written) || written != SealedBytes) return Error("invalid_key_data");
        if (Other(id, http, links) is not { } request) return Gone();
        // Only a device that holds the keys has any to give.
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (!await db.Devices.AnyAsync(d => d.UserId == me && d.SessionId == session && d.RemovedAt == null, ct)) return Error(StatusCodes.Status409Conflict, "no_keys");
        return links.Answer(request, buffer[..written]) ? Results.NoContent() : Gone();
    }

    /// <summary>The request as another session of the same person may see it: still unanswered.</summary>
    private static LinkRequests.Request? Other(Guid id, HttpContext http, LinkRequests links) =>
        links.Find(id, GomClaims.User(http.User)) is { Answered: false } r && r.Session != GomClaims.Session(http.User) ? r : null;
}
