using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// The rows a person's devices keep about others' keys, so pinned keys and verified marks follow them (E2E-60). Each is sealed
/// under their backup key: the server cannot read or change one, only keep it for them.
/// </summary>
public static class PinEndpoints
{
    /// <summary>A nonce and a tag with something between them, and room for the earlier keys of many start-overs.</summary>
    internal const int MinSealed = 29, MaxSealed = 4096;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record KeepRequest(string? AccountKey, string? Sealed);

    public static void MapPins(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/keys/pins", Read).RequireAuthorization();
        app.MapPut("/api/keys/pins/{about:guid}", Keep).RequireAuthorization();
    }

    /// <summary>The caller's own rows, under the keys they have now.</summary>
    private static async Task<IResult> Read(HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var rows = await db.KeptPins
            .Where(k => k.UserId == me && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation))
            .Select(k => new { about = k.AboutId, @sealed = k.Sealed }).ToListAsync(ct);
        return Results.Ok(new { pins = rows });
    }

    private static async Task<IResult> Keep(Guid about, KeepRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.AccountKey, KeyEndpoints.KeyBytes) is not { } account || KeyEndpoints.Bytes(request.Sealed, MinSealed, MaxSealed) is not { } box)
            return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        var held = await db.AccountKeys.Where(k => k.UserId == me).Select(k => new { k.PublicKey, k.Generation }).SingleOrDefaultAsync(ct);
        if (held is null || !held.PublicKey.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is null) return Error(StatusCodes.Status409Conflict, "no_keys");
        // Only about somebody the person has a one-to-one chat with, and themselves (their own earlier keys, E2E-68).
        if (about != me && !await db.Conversations.AnyAsync(c => c.Kind == ConversationKind.Direct
                && db.Members.Any(m => m.ConversationId == c.Id && m.UserId == me) && db.Members.Any(m => m.ConversationId == c.Id && m.UserId == about), ct))
            return Results.NotFound();
        await db.Database.ExecuteSqlAsync($"INSERT INTO kept_pins (user_id, generation, about_id, sealed) VALUES ({me}, {held.Generation}, {about}, {box}) ON CONFLICT (user_id, generation, about_id) DO UPDATE SET sealed = EXCLUDED.sealed", ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }
}
