using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// The content keys in a person's backup (docs/encryption.md §3): each sealed on one of their devices, one row per chat and key
/// number. A device adds them without the password; no request changes or removes one, so no device can lose what another put
/// there. Each row belongs to the keys it was sealed under, and only its own person is given it.
/// </summary>
public static class ContentKeyEndpoints
{
    /// <summary>A nonce, a 32 byte key sealed with AES-256-GCM, and its tag.</summary>
    internal const int SealedBytes = 60;
    /// <summary>The most one page of all a person's rows holds.</summary>
    internal const int PageSize = 500;
    /// <summary>The most one request may add.</summary>
    private const int MaxAdded = 100;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record Row(Guid Conversation, int Number, string? Sealed);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record AddRequest(string? AccountKey, Row[]? Keys);

    public static void MapContentKeys(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/keys/content/{conversation:guid}", Read).RequireAuthorization();
        app.MapGet("/api/keys/content", ReadAll).RequireAuthorization();
        app.MapPost("/api/keys/content", Add).RequireAuthorization();
    }

    /// <summary>The caller's own rows for one chat, under the keys they have now.</summary>
    private static async Task<IResult> Read(Guid conversation, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var rows = await db.ContentKeys
            .Where(k => k.UserId == me && k.ConversationId == conversation && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation))
            .OrderBy(k => k.Number).Select(k => new { number = k.Number, @sealed = k.Sealed }).ToListAsync(ct);
        return Results.Ok(new { keys = rows });
    }

    /// <summary>
    /// The same for every chat, a page at a time (<paramref name="after"/> and <paramref name="number"/>: the last row of the page
    /// before), for the device that replaces the keys (E2E-67).
    /// </summary>
    private static async Task<IResult> ReadAll(Guid? after, int? number, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var mine = db.ContentKeys.Where(k => k.UserId == me && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation));
        if (after is { } chat)
        {
            var last = number ?? 0;
            mine = mine.Where(k => EF.Functions.GreaterThan(ValueTuple.Create(k.ConversationId, k.Number), ValueTuple.Create(chat, last)));
        }
        var rows = await mine.OrderBy(k => k.ConversationId).ThenBy(k => k.Number).Take(PageSize + 1)
            .Select(k => new { conversation = k.ConversationId, number = k.Number, @sealed = k.Sealed }).ToListAsync(ct);
        return Results.Ok(new { keys = rows.Take(PageSize), more = rows.Count > PageSize });
    }

    private static async Task<IResult> Add(AddRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.AccountKey, KeyEndpoints.KeyBytes) is not { } account || request.Keys is not { Length: > 0 and <= MaxAdded } keys)
            return Error("invalid_key_data");
        var sealedRows = keys.Select(k => k is { Number: > 0 } ? KeyEndpoints.Bytes(k.Sealed, SealedBytes) : null).ToArray();
        if (sealedRows.Any(s => s is null)) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        var held = await db.AccountKeys.Where(k => k.UserId == me).Select(k => new { k.PublicKey, k.Generation }).SingleOrDefaultAsync(ct);
        // Sealed under keys that have been replaced since: nothing would open it.
        if (held is null || !held.PublicKey.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is null) return Error(StatusCodes.Status409Conflict, "no_keys");
        var chats = keys.Select(k => k.Conversation).Distinct().ToArray();
        if (await db.Members.CountAsync(m => m.UserId == me && chats.Contains(m.ConversationId), ct) != chats.Length) return Results.NotFound();
        foreach (var (key, bytes) in keys.Zip(sealedRows))
            await db.Database.ExecuteSqlAsync($"INSERT INTO content_keys (user_id, generation, conversation_id, number, sealed) VALUES ({me}, {held.Generation}, {key.Conversation}, {key.Number}, {bytes}) ON CONFLICT DO NOTHING", ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }
}
