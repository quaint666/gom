using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// Linking a device by QR code, the server's part (docs/encryption.md §5): it passes sealed keys from a device of a person to the
/// new one, and can open none of them. Either may show the code: the new device (it then takes the keys), or the one with the keys,
/// which the new one then scans and asks. Whatever is not theirs, has run out or was used answers 404 "link_gone".
/// </summary>
public static class DeviceLinkEndpoints
{
    /// <summary>HPKE's encapsulated key (32) and the sealed account and backup keys (64) with their tag (16).</summary>
    private const int SealedBytes = 32 + 64 + 16;
    /// <summary>The scanning device's public key and its stamp; also what a stamp adds to the sealed keys it is sent.</summary>
    private const int AskBytes = 32 + StampBytes;
    private const int StampBytes = 32;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record AnswerRequest(string? Sealed);

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record ScanRequest(string? Ask);

    public static void MapDeviceLinks(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/keys/link", Open).RequireAuthorization();
        app.MapGet("/api/keys/link/{id:guid}", Take).RequireAuthorization();
        app.MapGet("/api/keys/link/{id:guid}/device", Device).RequireAuthorization();
        app.MapPut("/api/keys/link/{id:guid}", Answer).RequireAuthorization();
        app.MapPut("/api/keys/link/{id:guid}/ask", Scan).RequireAuthorization();
        app.MapGet("/api/keys/link/{id:guid}/ask", Asked).RequireAuthorization();
    }

    private static IResult Gone() => Error(StatusCodes.Status404NotFound, "link_gone");

    private static IResult Open(HttpContext http, LinkRequests links) =>
        Results.Ok(new { id = links.Open(GomClaims.User(http.User), GomClaims.Session(http.User)), seconds = (int)LinkRequests.Lifetime.TotalSeconds });

    private static byte[]? Bytes(string? text, int length)
    {
        var buffer = new byte[length + 2];
        return text is not null && Convert.TryFromBase64String(text, buffer, out var written) && written == length ? buffer[..written] : null;
    }

    /// <summary>For the new device, having scanned a code: its public key for the one that showed it.</summary>
    private static IResult Scan(Guid id, ScanRequest body, HttpContext http, LinkRequests links)
    {
        if (Bytes(body.Ask, AskBytes) is not { } ask) return Error("invalid_key_data");
        return Other(id, http, links) is { } request && links.Scan(request, GomClaims.Session(http.User), ask) ? Results.NoContent() : Gone();
    }

    /// <summary>For the device that showed the code: who scanned it, null while nobody has.</summary>
    private static async Task<IResult> Asked(Guid id, HttpContext http, GomDbContext db, LinkRequests links, CancellationToken ct)
    {
        if (links.Find(id, GomClaims.User(http.User)) is not { Answered: false } request || request.Session != GomClaims.Session(http.User)) return Gone();
        if (request.Scanner is not { } scanner) return Results.Ok(new { ask = (string?)null, device = (string?)null });
        var label = await db.Sessions.Where(s => s.Id == scanner && s.RevokedAt == null).Select(s => s.DeviceLabel).SingleOrDefaultAsync(ct);
        return label is null ? Gone() : Results.Ok(new { ask = (string?)Convert.ToBase64String(request.Ask!), device = (string?)label });
    }

    /// <summary>For the session that asked, and no other: the sealed keys once, null while nobody has answered.</summary>
    private static IResult Take(Guid id, HttpContext http, LinkRequests links)
    {
        if (links.Find(id, GomClaims.User(http.User)) is not { } request || (request.Scanner ?? request.Session) != GomClaims.Session(http.User)) return Gone();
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
        if (links.Find(id, GomClaims.User(http.User)) is not { Answered: false } request) return Gone();
        // A scanned code is answered by the device that showed it, with a stamp; the new device's own code by another, without.
        var mine = request.Session == GomClaims.Session(http.User);
        if (mine != (request.Scanner is not null)) return Gone();
        if (Bytes(body.Sealed, request.Scanner is null ? SealedBytes : SealedBytes + StampBytes) is not { } sealedKeys) return Error("invalid_key_data");
        // Only a device that holds the keys has any to give.
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is null) return Error(StatusCodes.Status409Conflict, "no_keys");
        return links.Answer(request, sealedKeys) ? Results.NoContent() : Gone();
    }

    /// <summary>The request as another session of the same person may see it: still unanswered.</summary>
    private static LinkRequests.Request? Other(Guid id, HttpContext http, LinkRequests links) =>
        links.Find(id, GomClaims.User(http.User)) is { Answered: false } r && r.Session != GomClaims.Session(http.User) ? r : null;
}
